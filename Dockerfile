FROM node:26.15-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY site ./site
COPY scripts ./scripts

RUN mkdir -p /app/server/data && chown -R node:node /app
USER node

EXPOSE 3000
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/server/data

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/server.js"]
