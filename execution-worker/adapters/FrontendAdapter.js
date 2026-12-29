// =============================================
//   HackHub AI Execution Worker — Frontend Adapter
// =============================================
// Unified frontend adapter facade coordinating Next.js, Vite (React/Vue/Svelte),
// Create React App, Angular, Vue CLI, Nuxt, Astro, Remix, and generic React bundlers.

const BaseAdapter = require("./BaseAdapter");
const NextJsAdapter = require("./NextJsAdapter");
const NodeJsViteAdapter = require("./NodeJsViteAdapter");
const FrontendSpaAdapter = require("./FrontendSpaAdapter");
const { validateNodeManifests } = require("./nodePackageHelper");

class FrontendAdapter extends BaseAdapter {
  constructor() {
    super("FrontendAdapter", "JavaScript/TypeScript", "Frontend (React/Vite/Next/Angular/Vue)");
    this._delegate = null;
  }

  _buildDelegates() {
    return [new NextJsAdapter(), new NodeJsViteAdapter(), new FrontendSpaAdapter()];
  }

  async _ensureDelegate(projectDir) {
    if (this._delegate) return this._delegate;
    for (const candidate of this._buildDelegates()) {
      try {
        if (await candidate.detect(projectDir)) {
          this._delegate = candidate;
          this.framework = candidate.framework;
          return candidate;
        }
      } catch (_) {}
    }
    return null;
  }

  async detect(projectDir) {
    this._delegate = null;
    const matched = await this._ensureDelegate(projectDir);
    return Boolean(matched);
  }

  async _validateManifests(projectDir, options = {}) {
    const delegate = await this._ensureDelegate(projectDir);
    if (delegate && typeof delegate._validateManifests === "function") {
      return await delegate._validateManifests(projectDir, options);
    }
    return await validateNodeManifests(projectDir, options);
  }

  async install(projectDir, options = {}) {
    const delegate = await this._ensureDelegate(projectDir);
    if (!delegate) {
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: "No supported frontend framework detected for FrontendAdapter.",
        errors: ["No supported frontend framework detected in workspace."],
      };
    }
    return await delegate.install(projectDir, options);
  }

  async build(projectDir, options = {}) {
    const delegate = await this._ensureDelegate(projectDir);
    if (!delegate) {
      return {
        status: "failed",
        command: "",
        durationMs: 0,
        exitCode: 1,
        outputSummary: "No supported frontend framework detected for build.",
        errors: ["No supported frontend framework detected in workspace."],
        warnings: [],
      };
    }
    return await delegate.build(projectDir, options);
  }

  async test(projectDir, options = {}) {
    const delegate = await this._ensureDelegate(projectDir);
    if (!delegate) return await super.test(projectDir, options);
    return await delegate.test(projectDir, options);
  }

  async start(projectDir, port, options = {}) {
    const delegate = await this._ensureDelegate(projectDir);
    if (!delegate) return null;
    return await delegate.start(projectDir, port, options);
  }

  async cleanup(projectDir, options = {}) {
    if (this._delegate && typeof this._delegate.cleanup === "function") {
      return await this._delegate.cleanup(projectDir, options);
    }
    return await super.cleanup(projectDir, options);
  }
}

module.exports = FrontendAdapter;
