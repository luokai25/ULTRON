# Documentation

| Document | Purpose |
| --- | --- |
| [Architecture](architecture.md) | How the on-device app is put together |
| [Local-only migration](LOCAL_ONLY_MIGRATION.md) | What moved on-device, the free-tier router and plugin design |
| [Screen coverage](ULTRON-SCREEN-COVERAGE.md) | Canonical client screen and state inventory |
| [The activity box](ULTRON-ACTIVITY.md) | The live, tap-to-open list of what Ultron is doing, kept with the message |
| [Pictures in chat](ULTRON-PICTURES.md) | How attached pictures reach models that can see them, and what happens when none can |
| [Accounts & Browser](ULTRON-BROWSER.md) | Sign in to several accounts inside Ultron, each kept separate; what Ultron can and cannot see |
| [Dropbox storage and the chat player](ULTRON-STORAGE.md) | Where Ultron keeps files, how songs and videos play in chat, and how to download or save |
| [Connector routing](ULTRON-ROUTING.md) | How Ultron decides when to use your apps: @mentions, rules, model, and the benchmark |
| [Tool agent](ULTRON-TOOL-AGENT.md) | How Ultron finds, checks and runs any tool of a connected app, and which model does each step |
| [Prometheus runtime](ultron-prometheus-runtime.md) | Background reasoning, memory and self-improvement loop |
| [Constitution](constitution/IMPLEMENTATION_MAP.md) | Mapping the owner-provided ULTRON source to implementation |
| [Ubuntu environment](ULTRON-UBUNTU.md) | Ultron's Linux computer inside the app |
| [Mobile inference](airllm-mobile-engine.md) | Low-memory local model execution design |

## Start here

1. Read [Architecture](architecture.md).
2. Read [the phone app guide](../apps/phone/README.md).
3. Optionally read [the Python backend guide](../ultron-backend/README.md).

ultron is a single Android app. There is no web client and no hosted backend.
