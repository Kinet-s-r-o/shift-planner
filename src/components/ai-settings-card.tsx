"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { useBrowserNotifications } from "@/components/browser-notification-provider";
import { FormSubmitButton } from "@/components/form-submit-button";
import type { ActionState } from "@/components/entity-module.types";
import { useI18n } from "@/i18n/context";
import SearchableSelect from "@/components/searchable-select";
import { loadAiModels } from "@/server/actions/ai-models";
import type { AiModelOption } from "@/server/ai/models";
import { reasoningEffortSchema, type ExplicitReasoningEffort, type ReasoningEffort } from "@/server/ai/reasoning";

const initialState: ActionState = {
  status: "idle",
};

const reasoningLabelKeys: Record<ExplicitReasoningEffort, string> = {
  none: "ai.reasoningNone",
  minimal: "ai.reasoningMinimal",
  low: "ai.reasoningLow",
  medium: "ai.reasoningMedium",
  high: "ai.reasoningHigh",
  xhigh: "ai.reasoningXhigh",
  max: "ai.reasoningMax",
};

type AiSettingsValue = {
  provider: "openai" | "anthropic" | "gemini" | "custom";
  models: Record<"openai" | "anthropic" | "gemini" | "custom", string>;
  reasoningEfforts: Record<"openai" | "anthropic" | "gemini" | "custom", ReasoningEffort>;
  anthropicMaxTokens: number;
  hasOpenAiKey: boolean;
  hasAnthropicKey: boolean;
  hasGoogleKey: boolean;
  hasCustomKey: boolean;
  customBaseUrl: string;
};

type AiSettingsCardProps = {
  settings: AiSettingsValue;
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  readOnly?: boolean;
};

export function AiSettingsCard({ settings, action, readOnly = false }: AiSettingsCardProps) {
  const { t } = useI18n();
  const router = useRouter();
  const { notify } = useBrowserNotifications();
  const [state, formAction] = useActionState(action, initialState);
  const [provider, setProvider] = useState<AiSettingsValue["provider"]>(settings.provider);
  const [selectedModels, setSelectedModels] = useState(settings.models);
  const [selectedEfforts, setSelectedEfforts] = useState(settings.reasoningEfforts);
  const [anthropicMaxTokens, setAnthropicMaxTokens] = useState(String(settings.anthropicMaxTokens));
  const [models, setModels] = useState<AiModelOption[]>([]);
  const [modelsStatus, setModelsStatus] = useState<"loading" | "success" | "missing-key" | "missing-url" | "error">("loading");
  const [refreshModels, setRefreshModels] = useState(0);

  useEffect(() => {
    if (state.status === "success" && state.message) {
      notify({
        tone: "success",
        title: t("ai.title"),
        message: state.message,
      });
      setRefreshModels((value) => value + 1);
      router.refresh();
    }
  }, [notify, router, state.message, state.status]);

  useEffect(() => {
    if (state.status === "error" && state.message) {
      notify({
        tone: "error",
        title: t("ai.title"),
        message: state.message,
      });
    }
  }, [notify, state.message, state.status]);

  useEffect(() => {
    setProvider(settings.provider);
  }, [settings.provider]);

  useEffect(() => {
    setSelectedModels(settings.models);
  }, [settings.models]);

  useEffect(() => {
    setSelectedEfforts(settings.reasoningEfforts);
  }, [settings.reasoningEfforts]);

  useEffect(() => {
    setAnthropicMaxTokens(String(settings.anthropicMaxTokens));
  }, [settings.anthropicMaxTokens]);

  useEffect(() => {
    if (readOnly) return;
    let active = true;
    setModels([]);
    setModelsStatus("loading");
    loadAiModels(provider).then((result) => {
      if (!active) return;
      setModelsStatus(result.status);
      if (result.status === "success") setModels(result.models);
    }).catch(() => {
      if (active) setModelsStatus("error");
    });
    return () => { active = false; };
  }, [provider, readOnly, refreshModels, settings.hasOpenAiKey, settings.hasAnthropicKey, settings.hasGoogleKey, settings.hasCustomKey, settings.customBaseUrl]);

  const hasOpenAiKey = settings.hasOpenAiKey;
  const hasAnthropicKey = settings.hasAnthropicKey;
  const hasGoogleKey = settings.hasGoogleKey;
  const isConfigured = provider === "openai" ? hasOpenAiKey : provider === "anthropic" ? hasAnthropicKey : provider === "gemini" ? hasGoogleKey : settings.hasCustomKey;
  const providerDisplayName = provider === "openai" ? "OpenAI" : provider === "anthropic" ? "Anthropic" : provider === "gemini" ? "Google Gemini" : t("ai.customProvider");
  const availableEfforts = models.find((model) => model.value === selectedModels[provider])?.reasoningEfforts ?? [];
  const selectedEffort = selectedEfforts[provider];

  return (
    <section className="card stack settings-card-nointro">
      <div className="stack-tight">
        <p className="eyebrow">{t("ai.eyebrow")}</p>
        <h2>{t("ai.title")}</h2>
        <p className="muted">{t("ai.description")}</p>
      </div>

      <div className="settings-overview-grid">
        <article className="settings-overview-card">
          <span className="muted small-text">{t("ai.activeProvider")}</span>
          <strong>{providerDisplayName}</strong>
        </article>

        <article className="settings-overview-card">
          <span className="muted small-text">{t("ai.requiredKey")}</span>
          <strong>{isConfigured ? t("ai.keySet") : t("ai.keyMissing")}</strong>
        </article>

        <article className="settings-overview-card">
          <span className="muted small-text">{t("ai.scheduleGeneration")}</span>
          <strong>{t("ai.scaffolded")}</strong>
        </article>
      </div>

      <form action={formAction} className="stack">
        <fieldset disabled={readOnly} className="settings-group">
        <label className="field">
          <span className="field-label">{t("ai.providerLabel")}</span>
          <SearchableSelect
            name="provider"
            value={provider}
            onChange={(v) => setProvider(String(v) as AiSettingsValue["provider"])}
            className="field-control"
            options={[
              { value: "openai", label: "OpenAI" },
              { value: "anthropic", label: "Anthropic" },
              { value: "gemini", label: "Google Gemini" },
              { value: "custom", label: t("ai.customProvider") },
            ]}
          />
        </label>

        <label className="field">
          <span className="field-label">{t("ai.modelLabel")}</span>
          <select
            name="model"
            className="field-control"
            value={selectedModels[provider]}
            onChange={(event) => {
              setSelectedModels((current) => ({ ...current, [provider]: event.target.value }));
              setSelectedEfforts((current) => ({ ...current, [provider]: "default" }));
            }}
            aria-describedby="ai-model-status"
          >
            {!models.some((model) => model.value === selectedModels[provider]) ? (
              <option value={selectedModels[provider]}>{selectedModels[provider] || t("ai.modelSelect")}</option>
            ) : null}
            {models.map((model) => <option key={model.value} value={model.value}>{model.label}</option>)}
          </select>
        </label>
        {state.fieldErrors?.model?.[0] ? <span className="field-error">{state.fieldErrors.model[0]}</span> : null}
        {!readOnly ? (
          <div id="ai-model-status" className="muted" role="status">
            {modelsStatus === "loading" ? t("ai.modelsLoading") : null}
            {modelsStatus === "missing-key" ? t("ai.modelsMissingKey") : null}
            {modelsStatus === "missing-url" ? t("ai.customUrlMissing") : null}
            {modelsStatus === "error" ? t("ai.modelsError") : null}
            {modelsStatus === "success" && models.length === 0 ? t("ai.modelsEmpty") : null}
            {modelsStatus === "success" && models.length > 0 && !selectedModels[provider] ? t("ai.modelRequired") : null}
            {modelsStatus === "success" && models.length > 0 && selectedModels[provider] && !models.some((model) => model.value === selectedModels[provider]) ? t("ai.modelUnavailable") : null}
            {modelsStatus !== "loading" ? (
              <button type="button" className="button button-secondary" onClick={() => setRefreshModels((value) => value + 1)}>
                {t("ai.modelsRefresh")}
              </button>
            ) : null}
          </div>
        ) : <span id="ai-model-status" />}

        <label className="field">
          <span className="field-label">{t("ai.reasoningLabel")}</span>
          <select
            name="reasoningEffort"
            className="field-control"
            value={selectedEffort}
            aria-describedby="ai-reasoning-hint"
            aria-invalid={Boolean(state.fieldErrors?.reasoningEffort?.[0])}
            onChange={(event) => {
              const parsed = reasoningEffortSchema.safeParse(event.target.value);
              if (parsed.success) setSelectedEfforts((current) => ({ ...current, [provider]: parsed.data }));
            }}
          >
            <option value="default">{t("ai.reasoningDefault")}</option>
            {selectedEffort !== "default" && !availableEfforts.includes(selectedEffort) ? <option value={selectedEffort}>{t(reasoningLabelKeys[selectedEffort])}</option> : null}
            {availableEfforts.map((effort) => <option key={effort} value={effort}>{t(reasoningLabelKeys[effort])}</option>)}
          </select>
          <span id="ai-reasoning-hint" className="field-description">
            {state.fieldErrors?.reasoningEffort?.[0] ?? (availableEfforts.length === 0 ? t("ai.reasoningUnknown") : t("ai.reasoningHint"))}
          </span>
        </label>

        <div className="settings-grid">
          <article className="settings-overview-card stack-tight">
            <span className="field-label">{t("ai.openaiKeyLabel")}</span>
            <p className="muted">{hasOpenAiKey ? t("ai.openaiKeyStored") : t("ai.openaiKeyMissing")}</p>
            <label className="field">
              <span className="field-description">{t("ai.openaiKeepExisting")}</span>
              <input type="password" name="openAiApiKey" className="field-control" autoComplete="off" placeholder="sk-..." />
              {state.fieldErrors?.openAiApiKey?.[0] ? <span className="field-error">{state.fieldErrors.openAiApiKey[0]}</span> : null}
            </label>
            <label className="checkbox-field">
              <input type="checkbox" name="clearOpenAiApiKey" className="checkbox-control" />
              <span className="stack-tight">
                <span className="field-label">{t("ai.deleteOpenai")}</span>
                <span className="field-description">{t("ai.deleteOpenaiHint")}</span>
              </span>
            </label>
          </article>

          <article className="settings-overview-card stack-tight">
            <span className="field-label">{t("ai.anthropicKeyLabel")}</span>
            <p className="muted">{hasAnthropicKey ? t("ai.anthropicKeyStored") : t("ai.anthropicKeyMissing")}</p>
            <label className="field">
              <span className="field-description">{t("ai.anthropicKeepExisting")}</span>
              <input type="password" name="anthropicApiKey" className="field-control" autoComplete="off" placeholder="sk-ant-..." />
              {state.fieldErrors?.anthropicApiKey?.[0] ? <span className="field-error">{state.fieldErrors.anthropicApiKey[0]}</span> : null}
            </label>
            <label className="checkbox-field">
              <input type="checkbox" name="clearAnthropicApiKey" className="checkbox-control" />
              <span className="stack-tight">
                <span className="field-label">{t("ai.deleteAnthropic")}</span>
                <span className="field-description">{t("ai.deleteAnthropicHint")}</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">{t("ai.anthropicMaxTokensLabel")}</span>
              <input type="number" name="anthropicMaxTokens" className="field-control" min={1} max={Number.MAX_SAFE_INTEGER} step={1} required value={anthropicMaxTokens} onChange={(event) => setAnthropicMaxTokens(event.target.value)} aria-invalid={Boolean(state.fieldErrors?.anthropicMaxTokens?.[0])} aria-describedby={state.fieldErrors?.anthropicMaxTokens?.[0] ? "anthropic-max-tokens-hint anthropic-max-tokens-error" : "anthropic-max-tokens-hint"} />
              <span id="anthropic-max-tokens-hint" className="field-description">{t("ai.anthropicMaxTokensHint")}</span>
              {state.fieldErrors?.anthropicMaxTokens?.[0] ? <span id="anthropic-max-tokens-error" className="field-error">{state.fieldErrors.anthropicMaxTokens[0]}</span> : null}
            </label>
          </article>

          <article className="settings-overview-card stack-tight">
            <span className="field-label">{t("ai.googleKeyLabel")}</span>
            <p className="muted">{hasGoogleKey ? t("ai.googleKeyStored") : t("ai.googleKeyMissing")}</p>
            <label className="field">
              <span className="field-description">{t("ai.googleKeepExisting")}</span>
              <input type="password" name="googleApiKey" className="field-control" autoComplete="off" placeholder="AIza..." />
              {state.fieldErrors?.googleApiKey?.[0] ? <span className="field-error">{state.fieldErrors.googleApiKey[0]}</span> : null}
            </label>
            <label className="checkbox-field">
              <input type="checkbox" name="clearGoogleApiKey" className="checkbox-control" />
              <span className="stack-tight">
                <span className="field-label">{t("ai.deleteGoogle")}</span>
                <span className="field-description">{t("ai.deleteGoogleHint")}</span>
              </span>
            </label>
          </article>

          <article className="settings-overview-card stack-tight">
            <span className="field-label">{t("ai.customProvider")}</span>
            <label className="field">
              <span className="field-label">{t("ai.customUrlLabel")}</span>
              <span className="field-description" id="custom-ai-url-hint">{t("ai.customUrlHint")}</span>
              <input type="url" name="customBaseUrl" className="field-control" defaultValue={settings.customBaseUrl} aria-describedby={state.fieldErrors?.customBaseUrl?.[0] ? "custom-ai-url-hint custom-ai-url-error" : "custom-ai-url-hint"} aria-invalid={Boolean(state.fieldErrors?.customBaseUrl?.[0])} />
              {state.fieldErrors?.customBaseUrl?.[0] ? <span id="custom-ai-url-error" className="field-error">{state.fieldErrors.customBaseUrl[0]}</span> : null}
            </label>
            <p className="muted">{settings.hasCustomKey ? t("ai.customKeyStored") : t("ai.customKeyMissing")}</p>
            <label className="field">
              <span className="field-description">{t("ai.customKeyLabel")}</span>
              <input type="password" name="customApiKey" className="field-control" autoComplete="off" />
              {state.fieldErrors?.customApiKey?.[0] ? <span className="field-error">{state.fieldErrors.customApiKey[0]}</span> : null}
            </label>
            <label className="checkbox-field">
              <input type="checkbox" name="clearCustomApiKey" className="checkbox-control" />
              <span className="field-label">{t("ai.deleteCustomKey")}</span>
            </label>
          </article>
        </div>

        <div className="settings-note">
          <p className="muted">
            {t("ai.providerWarning", { provider: providerDisplayName })}
          </p>
        </div>

        {state.status === "error" && state.message ? <p className="form-error">{state.message}</p> : null}
        {state.status === "success" && state.message ? <p className="form-success">{state.message}</p> : null}

        <div className="sheet-actions">
          <FormSubmitButton label={t("ai.save")} />
        </div>
        </fieldset>
      </form>
    </section>
  );
}
