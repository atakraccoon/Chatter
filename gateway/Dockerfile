# Multi-platform image index verified for linux/amd64 and linux/arm64.
# Review and update this digest deliberately when applying base-image fixes.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

ENV NODE_ENV=production
WORKDIR /app

COPY gateway/package.json gateway/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY gateway/mrs1.mjs gateway/server.mjs gateway/request-origin.mjs gateway/enroll-complete.js gateway/mobile-enrollment.mjs gateway/session-monitor.mjs ./
COPY public/chatter/ptt-audio-worklet.js ./

RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080 8782
CMD ["node", "server.mjs"]
