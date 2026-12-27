FROM node:24-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 ECHOSOCIAL_STANDALONE=1
COPY package*.json ./
RUN npm ci
COPY . .
ARG NETWORKAI_BACKEND_URL=http://api:8080
ENV NETWORKAI_BACKEND_URL=$NETWORKAI_BACKEND_URL
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
