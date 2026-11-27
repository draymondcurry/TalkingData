ARG NODE_BASE_IMAGE=node:24-bookworm-slim
FROM ${NODE_BASE_IMAGE}

ARG CODEX_VERSION=0.172.0
RUN apt-get update \
    && apt-get install -y --no-install-recommends bubblewrap \
    && chmod u+s /usr/bin/bwrap \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global "@openai/codex@${CODEX_VERSION}" \
    && mkdir -p /data/codex \
    && chown -R node:node /data

WORKDIR /app
COPY --chown=node:node . .
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data CODEX_HOME=/data/codex
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
