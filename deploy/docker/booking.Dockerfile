FROM node:20-bookworm-slim
WORKDIR /app/apps/booking-site
COPY apps/booking-site/package.json apps/booking-site/package-lock.json ./
RUN npm install --omit=dev
COPY apps/booking-site/ ./
RUN mkdir -p /data/uploads
EXPOSE 8080
CMD ["sh", "-c", "mkdir -p /data/uploads && ln -sf /data/data.db /app/apps/booking-site/data.db && ln -sfn /data/uploads /app/apps/booking-site/uploads && node server.js"]
