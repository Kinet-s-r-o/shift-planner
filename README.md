## Target architecture

- Next.js App Router for web UI and server actions
- PostgreSQL as the primary database
- Prisma as the ORM and migration layer
- Better Auth for authentication and session management
- Worker process for reminders, holiday sync and AI jobs
- OpenAI, Anthropic, Google Gemini, or a custom OpenAI-compatible API behind a local provider interface
- Docker Compose for local and server deployment

## Current state

The current scaffold includes:

- project configuration
- Docker and Compose setup
- PostgreSQL schema draft
- permission catalog
- AI provider abstraction
- AI settings load available models using saved provider API keys and retain a selected model per provider. Save a new API key before loading its models.
- AI settings also allow a model's supported reasoning effort to be selected. The provider default preserves existing behavior; unknown capabilities are not guessed. Anthropic capabilities come from its models API, while OpenAI and Gemini use documented model-specific levels. Custom OpenAI-compatible endpoints can expose `supported_reasoning_efforts` per model.
- Anthropic's maximum output tokens can be configured in AI settings; existing configurations default to 8192. The selected model determines the maximum supported value. Responses are streamed from Anthropic and processed after completion.
- For a custom OpenAI-compatible API, save its base URL (including the version path, such as `/v1`) and API key, then select and save a model. The endpoint must support `/models` and `/chat/completions`. HTTP endpoints send the key and schedule data without encryption.
- Chat completion responses must contain a `choices` array with a text message. Invalid or incomplete responses are reported in the application, with response-shape diagnostics in the server log.
- After upgrading, run `npx prisma db push` to add the custom provider to the AI audit enum.
- worker entrypoint
- placeholder routes for all major modules

## Recommended next steps

1. Copy `.env.example` to `.env` and set a real `AUTH_SECRET`.
2. For a full local deployment, run `docker compose up -d --build`.
3. Open `http://localhost` and verify `http://localhost/api/health`.
4. For local development without Docker, use Node.js 24.22.1 and npm 12.2.3, then run `npm install`, `npx prisma generate`, `npx prisma db push`, `npm run dev`, and `npm run worker`.

npm 12 uses the version-pinned `allowScripts` policy in `package.json` for dependency install scripts. Review and update it with `npm approve-scripts` when upgrading those dependencies.

On upgrades, old MinIO containers may remain as Compose orphans. Stop them after confirming they are no longer needed; existing volumes are not removed automatically.

## Migration approach from the legacy app

1. Keep the legacy app as the business reference only.
2. Rebuild users, roles and permissions first.
3. Rebuild services, shift types and conditions.
4. Rebuild schedule and vacations with proper server-side validation.
5. Add reminders and AI generation on top of stable domain services.
