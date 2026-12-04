import "dotenv/config";
import express from "express";
import cors from "cors";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import { SYSTEM_PROMPT } from "./prompt.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(cors());
app.use(express.json({ limit: "64kb" }));
app.use(express.static(path.resolve(__dirname, "../frontend")));

const PORT = process.env.PORT || 3000;
const PRIMARY_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || "gemini-2.5-flash-lite";
const MODELS = [...new Set([PRIMARY_MODEL, FALLBACK_MODEL].filter(Boolean))];

const MIN_TURNS = 5;
const MAX_TURNS = 8;

const TRAP_WORDS = [
  "parapluie",
  "trombone",
  "chaussette",
  "escargot",
  "boussole",
  "thermos",
  "cactus",
  "spaghetti",
  "horloge",
  "bouteille",
];

const OPENING_VIBES = [
  "attaque directe et pince-sans-rire sur ce que fait un visiteur qui se retrouve bloqué devant un portique en 2046",
  "entrée en matière légère et décalée autour d'un détail trivial du quotidien ou d'une mauvaise habitude",
  "ouverture observatrice sur l'attitude, la patience ou l'impatience de quelqu'un qu'on soumet à un contrôle",
  "accroche surprenante avec un petit paradoxe concret, sans question scolaire",
  "accueil calme et ironique qui met tout de suite l'autre face à sa propre façon de répondre",
];

const IMPULSES = [
  "Creuse ce qu'il vient de dire ou pointe une nuance dans sa formulation.",
  "Change de terrain par rapport au tour précédent pour voir comment il s'adapte.",
  "Demande un exemple concret ou un ressenti précis plutôt qu'une réponse vague.",
  "Mets-le face à une petite contradiction ou une exaggeration de sa réponse.",
  "Reste léger et incisif, sans formules répétitives.",
];

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const sessions = new Map();

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function normalize(str) {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateWithFallback(contents, retriesPerModel = 2) {
  let lastError;

  for (const model of MODELS) {
    for (let attempt = 0; attempt <= retriesPerModel; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: SYSTEM_PROMPT,
            temperature: 1.1,
            topP: 0.95,
          },
        });
        return { response, model };
      } catch (err) {
        lastError = err;
        const status = err?.status || err?.code;
        const isRetryable =
          status === 429 || status === 500 || status === 503 || status === "UNAVAILABLE";

        if (!isRetryable) {
          throw err;
        }

        if (attempt < retriesPerModel) {
          const delayMs = 1200 * (attempt + 1);
          console.warn(
            `[${model}] occupé (${status}), nouvelle tentative dans ${delayMs}ms...`
          );
          await sleep(delayMs);
        } else {
          console.warn(
            `[${model}] toujours indisponible (${status}), bascule sur le modèle suivant...`
          );
        }
      }
    }
  }

  throw lastError;
}

function analyzeTurn(message, telemetry = {}, trapWord) {
  let delta = 0;
  const reasons = [];

  if (trapWord && normalize(message).includes(normalize(trapWord))) {
    delta += 80;
    reasons.push(`mot-piège "${trapWord}" repris dans la réponse`);
  }

  if (telemetry.isTrusted === false) {
    delta += 70;
    reasons.push("événement non natif (script ou automatisation)");
  }

  if (telemetry.pasted === true && message.length >= 40) {
    delta += 40;
    reasons.push(`texte collé (${message.length} caractères)`);
  }

  if (typeof telemetry.tabSwitches === "number" && telemetry.tabSwitches > 0) {
    delta += 25;
    reasons.push(`changement d'onglet (${telemetry.tabSwitches})`);
  }

  if (
    message.length >= 100 &&
    telemetry.backspaces === 0 &&
    typeof telemetry.typingMs === "number" &&
    telemetry.typingMs > 0 &&
    telemetry.typingMs < 3000
  ) {
    delta += 20;
    reasons.push("réponse longue très rapide sans correction");
  }

  return { delta, reasons };
}

function parseModelReply(rawText) {
  const verdictMatch = rawText.match(/\[\s*VERDICT\s*:\s*(HUMAIN|IA)\s*\]/i);
  const verdict = verdictMatch ? verdictMatch[1].toUpperCase() : null;

  const cleanReply = rawText
    .replace(/<<<MOTEUR:[\s\S]*?>>>/g, "")
    .replace(/\[\s*VERDICT\s*:\s*(HUMAIN|IA)\s*\]/gi, "")
    .trim();

  return { reply: cleanReply, verdict };
}

function buildEngineNote({ turn, suspicionScore, signals }) {
  const parts = [`Échange ${turn}/${MAX_TURNS}.`, pickRandom(IMPULSES)];

  if (turn < MIN_TURNS) {
    parts.push("Pas de verdict à ce stade.");
  } else if (turn < MAX_TURNS) {
    parts.push(
      "Tu peux conclure maintenant avec [VERDICT: HUMAIN] ou [VERDICT: IA] sur la dernière ligne si tu as tranché, sinon poursuis l'échange."
    );
  } else {
    parts.push(
      "Dernier échange : rends ton verdict final et termine la dernière ligne par [VERDICT: HUMAIN] ou [VERDICT: IA]."
    );
  }

  if (suspicionScore > 0) {
    const details = [...signals].join(" ; ");
    parts.push(`Signaux détectés : ${details}.`);
  } else {
    parts.push("Aucun signal technique suspect détecté sur ce tour.");
  }

  return `<<<MOTEUR: ${parts.join(" ")}>>>`;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, models: MODELS, activeSessions: sessions.size });
});

app.post("/api/start", async (_req, res) => {
  try {
    const sessionId = crypto.randomUUID();
    const trapWord = pickRandom(TRAP_WORDS);
    const vibe = pickRandom(OPENING_VIBES);

    const initialUserTurn = {
      role: "user",
      parts: [
        {
          text: `<<<MOTEUR: Ouverture de partie. Invente une première réplique originale en suivant cette intention : ${vibe}. Aucun verdict.>>>`,
        },
      ],
    };

    const { response, model } = await generateWithFallback([initialUserTurn]);
    const rawReply = response.text || "";
    const { reply } = parseModelReply(rawReply);

    sessions.set(sessionId, {
      history: [
        initialUserTurn,
        { role: "model", parts: [{ text: rawReply }] },
      ],
      turn: 0,
      trapWord,
      suspicionScore: 0,
      signals: new Set(),
      done: false,
      verdict: null,
      createdAt: Date.now(),
    });

    console.log(
      `[START] session=${sessionId.slice(0, 8)} | trapWord="${trapWord}" | model=${model}`
    );

    res.json({
      sessionId,
      reply,
      turn: 0,
      maxTurns: MAX_TURNS,
      trapWord,
      done: false,
      verdict: null,
    });
  } catch (err) {
    console.error("Erreur /api/start :", err);
    const status = err?.status === 429 ? 429 : 503;
    const msg =
      status === 429
        ? "Trop de requêtes d'un coup, attends quelques secondes et réessaie."
        : "Le détective est temporairement surchargé, réessaie dans quelques secondes.";
    res.status(status).json({ error: msg });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const { sessionId, message, telemetry } = req.body || {};
    const session = sessions.get(sessionId);

    if (!session) {
      return res.status(404).json({ error: "Session introuvable ou expirée." });
    }
    if (session.done) {
      return res.status(400).json({
        error: "Interrogatoire déjà terminé.",
        verdict: session.verdict,
      });
    }
    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Le message ne peut pas être vide." });
    }

    const cleanMessage = message.trim().slice(0, 1500);
    const nextTurn = session.turn + 1;

    const { delta, reasons } = analyzeTurn(cleanMessage, telemetry, session.trapWord);
    const nextScore = Math.min(100, session.suspicionScore + delta);
    const nextSignals = new Set(session.signals);
    for (const r of reasons) nextSignals.add(r);

    const engineNote = buildEngineNote({
      turn: nextTurn,
      suspicionScore: nextScore,
      signals: nextSignals,
    });

    console.log(
      `[CHAT] session=${sessionId.slice(0, 8)} | tour=${nextTurn}/${MAX_TURNS} | trapWord="${session.trapWord}" | +${delta} -> score=${nextScore}/100`
    );
    console.log("  message:", cleanMessage);
    console.log("  telemetry:", telemetry || {});
    console.log("  reasons:", reasons);
    console.log("  engineNote:", engineNote);

    const userTurn = {
      role: "user",
      parts: [{ text: `${cleanMessage}\n\n${engineNote}` }],
    };

    const { response, model } = await generateWithFallback([...session.history, userTurn]);
    const rawReply = response.text || "";
    let { reply, verdict } = parseModelReply(rawReply);

    session.history.push(userTurn, { role: "model", parts: [{ text: rawReply }] });
    session.turn = nextTurn;
    session.suspicionScore = nextScore;
    session.signals = nextSignals;

    if (session.turn < MIN_TURNS && verdict) {
      verdict = null;
    }

    if (session.turn >= MAX_TURNS && !verdict) {
      verdict = session.suspicionScore >= 40 ? "IA" : "HUMAIN";
    }

    if (verdict) {
      session.done = true;
      session.verdict = verdict;
    }

    console.log(`  modelUsed=${model} | verdict=${verdict || "aucun"}`);

    res.json({
      sessionId,
      reply,
      turn: session.turn,
      maxTurns: MAX_TURNS,
      done: session.done,
      verdict: session.verdict,
      suspicionScore: session.suspicionScore,
    });
  } catch (err) {
    console.error("Erreur /api/chat :", err);
    const status = err?.status === 429 ? 429 : 503;
    const msg =
      status === 429
        ? "Trop de requêtes d'un coup, attends quelques secondes et renvoie ta réponse."
        : "Le détective est temporairement surchargé, renvoie ta réponse dans quelques secondes.";
    res.status(status).json({ error: msg });
  }
});

setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, s] of sessions.entries()) {
    if (s.createdAt < cutoff) sessions.delete(id);
  }
}, 10 * 60 * 1000);

app.listen(PORT, () => {
  console.log(`Serveur prêt sur http://localhost:${PORT} (modèles : ${MODELS.join(" -> ")})`);
});