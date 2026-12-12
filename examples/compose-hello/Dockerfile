FROM node:24-alpine
WORKDIR /app
ARG SERVICE
ARG REVISION=local
LABEL org.opencontainers.image.revision=$REVISION
COPY ${SERVICE}.mjs ./server.mjs
USER node
CMD ["node", "server.mjs"]
