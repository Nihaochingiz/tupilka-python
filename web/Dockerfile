FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html .
COPY public public
COPY src src
ARG VITE_HOSTED_ONLINE=false
RUN npm run build
FROM nginx:alpine
ARG NGINX_CONFIG=nginx.conf
COPY ${NGINX_CONFIG} /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
