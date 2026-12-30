# Production image. Coolify builds this file. The patch matches .nvmrc.
# Node 25 and later do not ship Corepack.
FROM node:26.15.1-bookworm-slim AS base

# set for base and all layers that inherit from it
ENV NODE_ENV=production
ENV HUSKY=0

# OpenSSL is needed by Prisma and wget by container health checks.
RUN apt-get update && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends ca-certificates openssl wget \
  && rm -rf /var/lib/apt/lists/*

FROM base AS toolchain

# Keep compilers and package management out of the runtime image.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global corepack@0.36.0 \
  && corepack enable \
  && corepack prepare pnpm@12.21.0 --activate

# Install all node_modules, including dev dependencies
FROM toolchain AS deps

WORKDIR /myapp

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY patches ./patches
COPY prisma ./prisma
# prisma.config.ts imports this module, and postinstall runs prisma generate.
COPY app/lib/prisma-command-url.ts ./app/lib/prisma-command-url.ts
# HUSKY=0 skips the git hooks. The schema is here so postinstall can generate the client.
RUN CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile --prod=false

# Setup production node_modules
FROM toolchain AS production-deps

WORKDIR /myapp

COPY --from=deps /myapp/node_modules /myapp/node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm prune --prod --ignore-scripts

# Build the app
FROM toolchain AS build

WORKDIR /myapp

COPY --from=deps /myapp/node_modules /myapp/node_modules

COPY . .
RUN pnpm exec prisma generate && pnpm generate-icons && pnpm run build

# The runtime has no TypeScript loader or app source tree. Ship the same
# bounded reconciliation commands as the application, without dev dependencies.
RUN set -eu; for tool in reconcile-checkpoint-evidence reconcile-engagement-evidence reconcile-post-references migrate-wallet-encryption; do \
      node scripts/bundle-node.mjs "scripts/$tool.ts"; \
    done

# Finally, build the production image with minimal footprint
FROM base

# Runtime commands use Node directly. Package managers are only needed at build time.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
  /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-v*

# Empty unless the image build passes them. Unknown stays unknown at runtime.
ARG SOURCE_COMMIT=
ARG BUILD_TIME=
ENV SOURCE_COMMIT=${SOURCE_COMMIT}
ENV BUILD_TIME=${BUILD_TIME}

WORKDIR /myapp

COPY --from=production-deps /myapp/node_modules /myapp/node_modules

COPY --from=build /myapp/build /myapp/build
COPY --from=build /myapp/public /myapp/public
COPY --from=build /myapp/scripts /myapp/scripts
COPY --from=build /myapp/prisma /myapp/prisma
COPY --from=build /myapp/package.json /myapp/package.json
COPY --from=build /myapp/prisma.config.ts /myapp/prisma.config.ts
# prisma.config.ts imports this at migrate time. The rest of app/ is bundled.
COPY --from=build /myapp/app/lib/prisma-command-url.ts /myapp/app/lib/prisma-command-url.ts

EXPOSE 3000
USER node

# Run the bundled Prisma CLI and hand signals directly to the supervisor.
# The production entrypoint must work without access to the package registry.
CMD ["sh", "-c", "node ./node_modules/prisma/build/index.js migrate deploy && exec node ./scripts/start-prod.mjs"]
