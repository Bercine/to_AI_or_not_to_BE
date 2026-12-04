# To IA or not to BE — Portique du Musée 2046

Projet réalisé dans le cadre de la **Nuit de l'Info 2026**.  
Le joueur passe un interrogatoire de **5 à 8 tours** face au **Conservateur** du Musée des Réussites de l'Humanité (2006 → 2046) afin de prouver s'il est un humain ou s'il fait répondre une IA.

## Aperçu et fonctionnalités

* **Thème « Portique du Musée 2046 »** : interface sans framework (HTML/CSS/JS natifs), ambiance nuit profonde, accents cyan et or holographique, frise temporelle 2006 → 2046 et mise en page responsive.
* **Sessions multijoueurs isolées** : chaque partie initialise une session unique (`sessionId`) en mémoire côté serveur (`POST /api/start`), avec son propre historique, son compteur de tours et son score de suspicion.
* **Détection comportementale et pièges** :
  * télémétrie côté client (`pasted`, `tabSwitches`, `backspaces`, `typingMs`, `isTrusted`) ;
  * piège DOM invisible réservé aux bots/agents (`ai-trap`) et mot-piège aléatoire par session.
* **Interrogatoire dynamique** : prompt système orienté enquête, angles variés à chaque tour via le moteur côté serveur (`<<<MOTEUR: ...>>>`) et bascule automatique entre modèles Gemini (`gemini-3.5-flash-lite` puis `gemini-2.5-flash-lite` par défaut).

## Installation en local

### Prérequis
* **Node.js** (version 18 ou supérieure recommandée, testé sur Node.js v24) et **npm**.
* Une clé **Gemini API** (`GEMINI_API_KEY`).

### Étapes
1. Cloner le dépôt et se placer dans le dossier du projet :
   ```bash
   git clone <url-du-depot>
   cd to_AI_or_not_to_BE
