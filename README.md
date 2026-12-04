# To IA or not to BE — Portique du Musée 2046

Projet réalisé dans le cadre de la **Nuit de l'Info 2026**.  
Le joueur passe un interrogatoire de **5 à 8 tours** face au **Conservateur** du Musée des Réussites de l'Humanité (2006 → 2046) afin de prouver s'il est un humain ou s'il fait répondre une IA.

# https://to-ai-or-not-to-be.onrender.com/

> Le chatbot est directement accessible sur la page d'accueil de l'application (zone de dialogue du Conservateur et champ de saisie en bas d'écran).

## Aperçu et fonctionnalités

* **Thème « Portique du Musée 2046 »** : interface sans framework (HTML/CSS/JS natifs), ambiance nuit profonde, accents cyan et or holographique, frise temporelle 2006 → 2046 et mise en page responsive.
* **Sessions multijoueurs isolées** : chaque partie initialise une session unique (`sessionId`) en mémoire côté serveur (`POST /api/start`), avec son propre historique, son compteur de tours et son score de suspicion.
* **Détection comportementale et pièges** :
  * télémétrie côté client (`pasted`, `tabSwitches`, `backspaces`, `typingMs`, `isTrusted`) ;
  * piège DOM invisible réservé aux bots/agents (`ai-trap`) et mot-piège aléatoire par session.
* **Interrogatoire dynamique** : prompt système orienté enquête, angles variés à chaque tour via le moteur côté serveur (`<<<MOTEUR: ...>>>`) et bascule automatique entre modèles Gemini (`gemini-3.5-flash-lite` puis `gemini-2.5-flash-lite` par défaut).

## Stratégie de détection, moteur et limites

### 1. Stratégie de détection (double approche)
L'application croise **deux niveaux d'analyse** sur 5 à 8 échanges pour calculer un score de suspicion (sur 100) et orienter le jugement du Conservateur :

* **Analyse comportementale et technique (côté navigateur & serveur)** :
  * **Frappe et navigation** : mesure du temps d'écriture (`typingMs`), du nombre de corrections (`backspaces`), des changements d'onglet (`tabSwitches` — signe d'aller-retour vers un autre LLM) et de l'authenticité des événements (`isTrusted` pour repérer les scripts automatisés).
  * **Détection du copier-coller** : pénalisation lorsqu'une réponse longue est collée d'un bloc (`pasted`).
  * **Pièges anti-IA** : injection d'un texte invisible dans le DOM (`ai-trap`, font-size 0) et d'un **mot-piège aléatoire** par session ; si un bot ou un utilisateur copie-colle toute la question dans une IA externe qui reprend la consigne cachée, le serveur le repère immédiatement (+80 points).
* **Analyse conversationnelle (côté IA)** :
  * À chaque tour, le serveur injecte une directive dynamique (`<<<MOTEUR: ...>>>`) imposant un angle de relance différent (cohérence d'un détail, changement de registre, précision sensorielle ou concrète, prise à contre-pied) afin de sortir des réponses lisses et génériques typiques des LLM.

### 2. Modèle et moteur utilisés
* **Backend** : serveur **Node.js / Express** maintenant chaque partie en mémoire (`sessionId`, historique complet, score de suspicion et indices accumulés).
* **Modèles IA** : **API Google Gemini** (`@google/genai`), configurée sur `gemini-3.5-flash-lite` en modèle principal avec bascule automatique sur `gemini-2.5-flash-lite` en cas de surcharge ou limite de quota.

### 3. Limites
* **Faux positifs possibles** : un humain qui rédige sa réponse dans un éditeur externe avant de la coller, qui change d'onglet pendant la partie ou qui tape très vite sans faute peut faire monter le score de suspicion.
* **Contournement manuel** : un joueur qui génère ses réponses sur un second appareil et les recopie lettre par lettre au clavier contourne la télémétrie technique (le verdict repose alors uniquement sur l'analyse du style par le LLM).
* **Persistance et nature probabiliste** : les sessions sont conservées en mémoire vive (effacées au redémarrage du serveur) et l'évaluation linguistique d'un LLM reste probabiliste plutôt qu'une preuve formelle.

## Structure du projet

```text
.
├── backend/
│   ├── prompt.js          # Prompt système du Conservateur
│   ├── server.js          # Serveur Express, gestion des sessions, télémétrie et appel Gemini
│   └── package.json
└── frontend/
    ├── index.html         # Structure de la page et éléments d'interface
    ├── style.css          # Styles et adaptation mobile/desktop
    ├── wait-indicator.js  # Indicateur de chargement pendant la réflexion
    └── app.js             # Logique de chat, télémétrie et affichage du verdict
```

## Installation en local

### Prérequis
* **Node.js** (version 18 ou supérieure recommandée, testé sur Node.js v24) et **npm**.
* Une clé **Gemini API** (`GEMINI_API_KEY`).

### Étapes
1. Cloner le dépôt et se placer dans le dossier du projet :
   ```bash
   git clone [https://github.com/Bercine/to_AI_or_not_to_BE.git](https://github.com/Bercine/to_AI_or_not_to_BE.git)
   cd to_AI_or_not_to_BE
   ```
2. Installer les dépendances du serveur :
   ```bash
   cd backend
   npm install
   ```
3. Créer un fichier `.env` dans `backend/` :
   ```env
   GEMINI_API_KEY=ta_cle_api_gemini
   PORT=3000
   ```
   *(Variables optionnelles : `GEMINI_MODEL` et `GEMINI_FALLBACK_MODEL`.)*
4. Lancer le serveur en local :
   ```bash
   node --watch server.js
   ```
   *(Ou `node server.js` sans rechargement automatique.)*
5. Ouvrir `http://localhost:3000` dans le navigateur.

## Déploiement (Render)

* **Dépôt** : branche `main` (déploiement manuel ou automatique sur Render après un `git push`).
* **Root Directory** : `backend`
* **Build Command** : `npm install`
* **Start Command** : `node server.js`
* **Variables d'environnement** : `GEMINI_API_KEY` (et optionnellement `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL`).
