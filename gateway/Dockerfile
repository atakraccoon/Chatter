FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY mrs1.mjs server.mjs enroll-complete.js ./

USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
