# Passerelle en conteneur : interface, API et ligne de commande, exécutées par Node.js 24.
#   docker build -t passerelle .
#   docker run --rm -p 127.0.0.1:8080:8080 -e PASSERELLE_TOKEN=… passerelle
# Variante AI help, avec clickhouse local et Vector pour les épreuves des propositions (deploy/docker/compose.yaml) :
#   docker build --target ai-help -t passerelle:ai-help .
# Configuration : montez votre fichier sur /etc/passerelle/passerelle.yaml.
# Le jeton est obligatoire : l'image écoute sur 0.0.0.0, et le service refuse de démarrer sans jeton hors de la boucle locale.
# Le binaire autonome et l'unité systemd restent la voie d'installation sur serveur (docs/INSTALL.md).

# Image de clickhouse local pour la variante AI help (voir plus bas) ; à figer par empreinte : …:26.9.27.3@sha256:…
ARG CLICKHOUSE_IMAGE=clickhouse/clickhouse-server:26.9.27.3

FROM node:24-slim AS build
WORKDIR /src
# esbuild (réunit les modules en un fichier) est la seule dépendance de construction utile ici ; postject, celle du
# binaire autonome, n'est pas lancé : --ignore-scripts, et la construction se fait avec --no-binary
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY scripts ./scripts
COPY src ./src
COPY examples ./examples
RUN node scripts/build.mjs --no-binary

FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PASSERELLE_LISTEN=0.0.0.0:8080 \
    PASSERELLE_CONFIG=/etc/passerelle/passerelle.yaml
COPY packaging/passerelle.yaml /etc/passerelle/passerelle.yaml
COPY LICENSE NOTICE /opt/passerelle/
COPY --from=build /src/dist/passerelle.cjs /src/dist/passerelle.html /opt/passerelle/
# Utilisateur sans privilège de l'image Node ; compatible avec --read-only et un /tmp en tmpfs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/opt/passerelle/passerelle.cjs"]
CMD ["serve"]

# --- Variante AI help : clickhouse local et Vector, pour compiler et exécuter les propositions hors de la production ---
# Vector : l'archive de la release, vérifiée par sa somme SHA-256 (vector-0.59.0-SHA256SUMS de la release).
# Téléchargée par Node (l'image n'a ni curl ni wget), puis vérifiée avant d'être ouverte.
FROM node:24-slim AS vector
ARG VECTOR_VERSION=0.59.0
ARG VECTOR_SHA256=fb15878d1cd68445e0658792a8fa7ccf02ae8a353c6cc5d6fe867b171993e19f
RUN node -e "fetch(process.argv[1]).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(b => require('fs').writeFileSync('/tmp/vector.tar.gz', Buffer.from(b)))" \
      "https://github.com/vectordotdev/vector/releases/download/v${VECTOR_VERSION}/vector-${VECTOR_VERSION}-x86_64-unknown-linux-gnu.tar.gz" \
 && echo "${VECTOR_SHA256}  /tmp/vector.tar.gz" | sha256sum -c - \
 && mkdir /out && tar -xzf /tmp/vector.tar.gz -C /tmp \
 && cp /tmp/vector-x86_64-unknown-linux-gnu/bin/vector /out/vector

# ClickHouse : le binaire de l'image officielle, celle que la CI du dépôt emploie pour ses bancs (CLICKHOUSE_IMAGE, en
# tête de fichier, se fige par empreinte : --build-arg CLICKHOUSE_IMAGE=clickhouse/clickhouse-server:26.9.27.3@sha256:…)
FROM ${CLICKHOUSE_IMAGE} AS clickhouse

FROM runtime AS ai-help
COPY --from=vector /out/vector /usr/local/bin/vector
COPY --from=clickhouse /usr/bin/clickhouse /usr/local/bin/clickhouse
ENV PASSERELLE_CLICKHOUSE_LOCAL="/usr/local/bin/clickhouse local" \
    PASSERELLE_VECTOR_BIN=/usr/local/bin/vector

# Image par défaut (docker build sans --target) : sans les outils d'épreuve
FROM runtime
