import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import { createInterface } from 'node:readline/promises';
import { SYSTEM_PROMPT } from './prompt.js';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const rl = createInterface({ input: process.stdin, output: process.stdout });

const MIN_TURNS = 5;
const MAX_TURNS = 8;

const chat = ai.chats.create({
  model: 'gemini-3.5-flash-lite',
  config: { systemInstruction: SYSTEM_PROMPT },
});

let askedAt = Date.now();

async function sendToDetective(text) {
  const res = await chat.sendMessage({ message: text });
  const rawText = res.text;
  const match = rawText.match(/\[VERDICT:(HUMAIN|IA)\]/);
  const verdict = match ? match[1] : null;
  const cleanText = rawText
    .replace(/\[VERDICT:(HUMAIN|IA)\]/g, '')
    .replace(/<<<MOTEUR:[\s\S]*?>>>/g, '')
    .trim();

  console.log(`\nDétective : ${cleanText}\n`);
  askedAt = Date.now();
  return verdict;
}

function countWords(text) {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function signals(text, seconds) {
  const words = countWords(text);
  const dash = /[—–]/.test(text) ? 'oui' : 'non';
  const list = /(^|\n)\s*([-*•]|\d+[.)])\s|\*\*/.test(text) ? 'oui' : 'non';
  const startsUpper = /^[A-ZÀ-Ý]/.test(text.trim()) ? 'oui' : 'non';
  const endsPunct = /[.!?…]$/.test(text.trim()) ? 'oui' : 'non';
  return `délai ${seconds}s, ${words} mots, tiret long: ${dash}, liste/markdown: ${list}, majuscule au début: ${startsUpper}, ponctuation finale: ${endsPunct}`;
}

function formCheck(text) {
  const words = countWords(text);
  const noAccents = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const hasE = /e/i.test(noAccents);
  return `mots: ${words}, contient la lettre e: ${hasE ? 'oui' : 'non'}`;
}

function engineNote(turn, clean, seconds) {
  const info = `Signaux : ${signals(clean, seconds)}. Vérification exacte (calculée par le code, ne compte jamais toi-même) : ${formCheck(clean)}.`;
  const verdictRule =
    "Si tu rends le verdict : 4 à 6 phrases, cite 2 ou 3 indices précis, annonce ton niveau de certitude (faible, moyen ou fort) et dis ce qui t'a fait hésiter.";

  if (turn < MIN_TURNS) {
    return `\n<<<MOTEUR: Tour ${turn}/${MAX_TURNS}. ${info} Continue avec un nouveau test, pas de verdict.>>>`;
  }
  if (turn < MAX_TURNS) {
    return `\n<<<MOTEUR: Tour ${turn}/${MAX_TURNS}. ${info} Si tes indices sont solides, rends ton verdict avec la balise. Sinon, lance un test ciblé. ${verdictRule}>>>`;
  }
  return `\n<<<MOTEUR: Tour ${turn}/${MAX_TURNS} (DERNIER TOUR). ${info} Rends obligatoirement ton verdict avec [VERDICT:HUMAIN] ou [VERDICT:IA]. ${verdictRule}>>>`;
}

await sendToDetective(
  "Commence l'interrogatoire par une phrase d'accroche d'une ligne, puis pose ta première question."
);

for (let turn = 1; turn <= MAX_TURNS; turn++) {
  const input = (await rl.question(`Toi (${turn}/${MAX_TURNS}, /quit pour sortir) : `)).trim();
  if (input === '/quit') break;

  const seconds = ((Date.now() - askedAt) / 1000).toFixed(1);
  const clean = input.replace(/\[VERDICT:[^\]]*\]|<<<MOTEUR[\s\S]*?>>>/g, '');

  const verdict = await sendToDetective(clean + engineNote(turn, clean, seconds));
  if (verdict) {
    console.log(`--- Fin de l'interrogatoire (Verdict détecté : ${verdict}) ---`);
    break;
  }
}

rl.close();