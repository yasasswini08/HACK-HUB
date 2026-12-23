# Hardened non-root image for HackHub Round 2 Execution Worker
# SECURITY WARNING: Do NOT use shared-UID `container_self` mode for ordinary or concurrent
# student execution. Sanitizing child `process.env` does NOT prevent same-UID processes from
# reading worker secrets in `/proc/<worker_pid>/environ` or process memory.
# Production deployments MUST use dedicated per-job Docker isolation (`docker_container` with
# `hackhub-sandbox:latest`, DOCKER_EXECUTION_VERIFIED=true). Disposable single-job microVMs
# (`CONTAINER_SELF_ISOLATION_SCOPE=disposable_per_job_microvm`, `MAX_CONCURRENT_JOBS=1`) still
# require per-job ephemeral callback credentials or an external secret boundary outside the VM.
FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ca-certificates \
    python3 \
    python3-venv \
    python3-pip \
  && rm -rf /var/lib/apt/lists/*

# Create unprivileged runtime user (no login shell, no sudo)
RUN groupadd -g 10001 hackhub \
  && useradd -u 10001 -g hackhub -m -d /home/hackhub -s /usr/sbin/nologin hackhub

WORKDIR /app
COPY package*.json ./
# NOTE: Commit execution-worker/package-lock.json for reproducible `npm ci` builds.
# Toolchain coverage: includes Node 20 (npm), git, and Python 3 (venv/pip) running as non-root UID 10001.
# Omitted from base image (install in dedicated hackhub-sandbox image if needed for Java/monorepos):
#   - OpenJDK (javac/java), Maven (mvn), Gradle (gradle)
#   - pnpm, yarn
#   - Docker CLI / daemon (worker host or sidecar must provide isolation boundary)
#   - Playwright / headless Chromium (in-container HTTP health probes run via Node without Chromium)
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --ignore-scripts; else npm install --omit=dev --ignore-scripts --no-audit --no-fund; fi

COPY . ./
RUN mkdir -p /tmp/hackhub-sandboxes && chown -R hackhub:hackhub /app /tmp/hackhub-sandboxes

USER 10001:10001
ENV NODE_ENV=production \
    PORT=5050 \
    GIT_LFS_SKIP_SMUDGE=1 \
    GIT_TERMINAL_PROMPT=0 \
    PIP_NO_INPUT=1

EXPOSE 5050
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5050/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]

