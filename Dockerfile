# Stage 1: Build Vite frontend
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json bun.lock* package-lock.json* ./
RUN npm install
COPY . .
RUN npm run build

# Stage 2: Production runtime
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    IN_DOCKER=1 \
    PORT=8080

COPY package.json ./
RUN npm install --omit=dev
COPY --from=builder /app/dist ./dist
COPY server.js firebase-applet-config.json ./

EXPOSE 8080
CMD ["node", "server.js"]
