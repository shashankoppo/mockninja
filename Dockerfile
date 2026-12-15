FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_SUPABASE_URL=https://placeholder.supabase.co
ARG VITE_SUPABASE_ANON_KEY=placeholder-anon-key
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY

# Refuse a demo-mode image. An empty ANON_KEY used to build successfully and
# ship a site that cannot sign in or load data.
RUN node -e "const k=process.env.VITE_SUPABASE_ANON_KEY||''; if(!k||k==='placeholder-anon-key'||k==='placeholder'){console.error('BUILD FAILED: ANON_KEY is missing, so the site would launch in demo mode.'); console.error('Coolify -> Environment Variables: set ANON_KEY, then redeploy with the build cache cleared.'); console.error('New server: sh selfhost/utils/coolify-env.sh'); console.error('Database already initialized: JWT_SECRET=<existing> sh selfhost/utils/coolify-env.sh --anon-key'); process.exit(1);}" \
 && npm run build

FROM nginx:1.27-alpine

RUN apk add --no-cache curl

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8063

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:8063/healthz || exit 1
