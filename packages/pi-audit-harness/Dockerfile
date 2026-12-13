# Workbench API, distinct from the two-route hosted runtime.
FROM node:20-alpine
WORKDIR /app/packages/pi-audit-harness
COPY packages/pi-audit-harness/package*.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY packages/pi-audit-harness/src ./src
COPY packages/pi-audit-harness/tsconfig.json ./
RUN ./node_modules/.bin/tsc
COPY contracts /app/contracts
COPY rules /app/rules
COPY datasets/cases_index.json /app/datasets/cases_index.json
COPY datasets/samples /app/datasets/samples
ENV PORT=8000
EXPOSE 8000
USER node
CMD ["node","dist/src/server.js"]
