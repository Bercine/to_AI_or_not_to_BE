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

const STARTERS = [
  "Quel est le truc le plus stupide que tu aies fait par pure flemme ?",
  "Quel plat que tout le monde adore te dégoûte vraiment ?",
  "Raconte une petite honte ou un moment gênant qui te revient sans raison.",
  "Quel réflexe ou manie ridicule as-tu gardé depuis l'enfance ?",
  "Quelle est la pire décision que tu aies prise cette année et comment tu la défends ?",
  "Quelle odeur ou quel bruit te rend nostalgique sur le coup ?",
  "Quel est le débat le plus inutile dans lequel tu t'es déjà pris la tête ?",
  "Quel truc tu fais quand personne ne regarde mais que tu nierais si on te voyait ?",
];

const TURN_ANGLES = [
  "Teste la cohérence d'un détail précis de sa réponse précédente.",
  "Change de registre par rapport au tour d'avant pour éviter la routine.",
  "Demande une précision concrète, chiffrée ou sensorielle plutôt qu'une généralité.",
  "Prends-le légèrement à contre-pied sur ce qu'il vient d'affirmer.",
  "Observe si sa façon d'écrire correspond à une réaction spontanée ou à une réponse préparée.",
];

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const sessions = new Map();

function pickTrapWord() {
  return TRAP_WORDS[Math.floor(Math.random() * TRAP_WORDS.length)];
}

function pickStarter() {
  return STARTERS[Math.floor(Math.random() * STARTERS.length)];
}

function pickTurnAngle(turn) {
  return TURN_ANGLES[(turn - 1 + Math.floor(Math.random() * TURN_ANGLES.length)) % TURN_ANGLES.length];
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
            temperature: 1.15,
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
    reasons.push(`mot-piège "${trapWord}" détecté dans la réponse`);
  }

  if (telemetry.isTrusted === false) {
    delta += 70;
    reasons.push("frappe ou clic non humain (script/extension)");
  }

  if (telemetry.pasted === true && message.length >= 40) {
    delta += 40;
    reasons.push(`texte collé (${message.length} caractères)`);
  }

  if (typeof telemetry.tabSwitches === "number" && telemetry.tabSwitches > 0) {
    delta += 25;
    reasons.push(`changement d'onglet (${telemetry.tabSwitches} fois)`);
  }

  if (
    message.length >= 100 &&
    telemetry.backspaces === 0 &&
    typeof telemetry.typingMs === "number" &&
    telemetry.typingMs > 0 &&
    telemetry.typingMs < 3000
  ) {
    delta += 20;
    reasons.push("longue réponse très rapide sans aucune correction");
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
  const parts = [`Tour ${turn}/${MAX_TURNS}.`, pickTurnAngle(turn)];

  if (turn < MIN_TURNS) {
    parts.push("Aucun verdict.");
  } else if (turn < MAX_TURNS) {
    parts.push("Tu peux conclure avec [VERDICT: HUMAIN] ou [VERDICT: IA] si tu as assez d'éléments, sinon continue.");
  } else {
    parts.push("Dernier tour : rends ton verdict final et termine par [VERDICT: HUMAIN] ou [VERDICT: IA].");
  }

  if (suspicionScore > 0) {
    const details = [...signals].join(" ; ");
    parts.push(
      `Indices télémétrie/pièges (score ${suspicionScore}/100) : ${details}. Exploite-les subtilement sans citer le score ni le code.`
    );
  }

  return `<<<MOTEUR: ${parts.join(" ")}>>>`;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, models: MODELS, activeSessions: sessions.size });
});

app.post("/api/start", async (_req, res) => {
  try {
    const sessionId = crypto.randomUUID();
    const trapWord = pickTrapWord();
    const starterHint = pickStarter();

    const initialUserTurn = {
      role: "user",
      parts: [
        {
          text: `<<<MOTEUR: Début (tour 0/8). Accueille au portique et lance cette idée à ta façon : "${starterHint}" Aucun verdict.>>>`,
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
      verdict = session.suspicionScore >= 50 ? "IA" : "HUMAIN";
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