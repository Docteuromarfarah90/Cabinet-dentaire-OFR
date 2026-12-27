FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV PORT=3000
ENV DATABASE_PATH=/app/data/cabinet.sqlite
ENV UPLOAD_DIR=/app/public/uploads/radiographs

RUN mkdir -p /app/data /app/public/uploads/radiographs

EXPOSE 3000

CMD ["sh", "-c", "node scripts/migrate.js && node scripts/seed.js && node src/server.js"]
