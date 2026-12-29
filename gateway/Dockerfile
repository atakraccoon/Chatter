# Multi-platform image index verified for linux/amd64 and linux/arm64.
# Review and update this digest deliberately when applying base-image fixes.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

ENV NODE_ENV=production
WORKDIR /app

COPY gateway/package.json gateway/package-lock.json ./
# The pinned upstream base predates Alpine's BusyBox security update. Pin the
# fixed packages and remove package managers after installing dependencies;
# neither npm nor Yarn is needed while the gateway is running.
RUN apk add --no-cache busybox=1.38.0-r13 busybox-binsh=1.38.0-r13 ssl_client=1.38.0-r13 \
    && npm ci --omit=dev --no-audit --no-fund \
    && rm -rf /usr/local/lib/node_modules /opt/yarn-v* /root/.npm \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
        /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY gateway/mrs1.mjs gateway/server.mjs gateway/request-origin.mjs gateway/enroll-complete.js gateway/mobile-enrollment.mjs gateway/session-monitor.mjs ./
COPY public/chatter/ptt-audio-worklet.js ./

RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080 8782
CMD ["node", "server.mjs"]
