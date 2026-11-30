# Production-style image: builds the SPA and serves `client/dist` with nginx.
# (Local development does not need this image  `npm run dev` is faster.)
FROM node:22-bookworm-slim AS build

# Base URL of the API, baked into the bundle at build time (Vite inlines all
# VITE_* vars). Empty means same-origin  set it when API and SPA host apart.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY vendor/picomatch ./vendor/picomatch
COPY shared/package.json shared/tsconfig.json ./shared/
COPY client/package.json client/tsconfig.json ./client/
COPY server/package.json ./server/
RUN npm ci --workspace client --include-workspace-root

COPY shared ./shared
COPY client ./client
# @dmb/shared resolves to source via the Vite alias, so no shared build needed.
RUN npm run build --workspace client

FROM nginx:1.30.8-alpine
COPY --from=build /app/client/dist /usr/share/nginx/html
# SPA fallback: every unknown path serves index.html.
RUN printf 'server {\n\
  listen 80;\n\
  server_tokens off;\n\
  root /usr/share/nginx/html;\n\
  add_header X-Content-Type-Options "nosniff" always;\n\
  add_header Referrer-Policy "strict-origin-when-cross-origin" always;\n\
  add_header X-Frame-Options "DENY" always;\n\
  add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;\n\
  location /assets/ {\n\
    try_files $uri =404;\n\
    expires 1y;\n\
  }\n\
  location = /index.html {\n\
    expires -1;\n\
  }\n\
  location / {\n\
    try_files $uri $uri/ /index.html;\n\
  }\n\
}\n' > /etc/nginx/conf.d/default.conf
EXPOSE 80
