# Consignes pour Claude

## Modèles d’IA
- Par défaut, un modèle d’IA est un service distant, tiers, joint par le réseau : `endpoint`, `model`, `model_token`. Ne jamais supposer qu’il tourne sur la même machine que Passerelle.
- Un modèle local à la machine (Ollama ou llama.cpp sur la boucle locale) peut aussi servir, notamment pour les tests. Le code, la configuration et les tests acceptent les deux cas, sans que le cas local affaiblisse les garanties du cas distant (TLS, jeton, données envoyées).

## Documents de conception
- Une demande de conception appelle la conception seule : pas de plan, de lots, de phases ni de priorités sans demande explicite.
- Si l’hébergement (local ou distant), l’authentification ou le contenu attendu du document ne sont pas clairs, poser la question avant d’écrire.

## Livraison des fichiers
- Les documents de conception vont dans le projet claude.ai « Passerelle » (`claude/*.md`), pas dans le dépôt.
- Dès qu’un fichier est écrit, donner son chemin et l’envoyer à Olivier (SendUserFile), sans attendre qu’il le demande.
