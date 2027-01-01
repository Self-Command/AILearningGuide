# Discover AI: A Learning Guide

A desktop app that teaches you how modern AI works by letting you play with it.

There are 62 small hands-on labs. In each one you move a slider, click a word, or train a tiny model, and you watch what changes. Next to every lab there is a short lesson that explains what you just saw. You can read it in short, simple sentences, in plain everyday words, or in the more technical version.

**[Try it in your browser](https://fazmin.github.io/AILearningGuide/)**. There's nothing to install.

![A tour of Discover AI: picking Simple, Plain or Standard in the welcome tour, scrolling the learning map, guessing before the answer in a math lab, dragging sliders in the single neuron lab, answering checkpoint questions, marking a lab complete, stepping gradient descent and backpropagation, the glossary, searching with Cmd+K, clicking words in the attention lab, training a tiny language model, splitting a training run across GPUs, switching between Simple, Plain and Standard, accessibility options and text size, AI guide settings, the connections map, and dark theme](docs/screenshots/demo.gif)

[Watch the tour as a video](docs/screenshots/demo.mp4) for a sharper version.

## About

I wanted to create a single place for anyone to learn AI. One that runs on your own computer, keeps track of what you've learned, lets you challenge yourself when you're ready, and makes hard ideas easier to understand through visuals and hands-on play.

## What's inside

The 62 labs are split into seven groups. You can go in order or jump to whatever you're curious about.

| Group | What you'll learn |
| --- | --- |
| **Start with the groundwork** (1 to 8) | What AI is, three math labs (vectors and matrices, slopes and gradients, probability and surprise), data and features, classic machine learning, the training loop, and how we know a model works |
| **Build the foundations** (9 to 17) | Tokens and embeddings, a neural network whose parameters you turn like knobs, a single neuron, stacking neurons, loss and gradient descent, backpropagation, training dynamics, why GPUs matter, and the main model types |
| **Look inside models** (18 to 24) | Next-token prediction, attention, the transformer block, the KV cache, attention at scale, scaling laws, and structured decoding |
| **Build with a trained model** (25 to 30) | Search with embeddings, RAG, tools and function calling, agents, multimodal models, and failure modes and safety |
| **Explore the frontier** (31 to 39) | Reinforcement learning, post-training, in-context learning and reasoning, diffusion, the AI ecosystem, ethics, interpretability, and what AGI and superintelligence mean |
| **Pretrain a model** (40 to 50) | A full training run: splitting it across GPUs, building a dataset, synthetic data, hyperparameters, optimizers, training from scratch, evaluation, keeping a run stable, mixture-of-experts training, and mid-training with data mixtures |
| **Adapt and ship a model** (51 to 62) | Fine-tuning, LoRA, model merging, training an embedding model, instruction tuning, preference tuning, reasoning models, RL environments for agents, quantization, distillation, serving, and a final "ship it" capstone |

## Screenshots

**Learning map.** The home screen shows all seven groups of labs and how far you've got.

![The learning map on the home screen](docs/screenshots/home.jpg)

**Math foundations.** Three labs cover vectors and matrices, slopes and gradients, and probability. Each one asks you to guess before it shows the answer, then lets you check the guess in the picture.

![The vectors and matrices lab, with a prediction answered](docs/screenshots/vectors-matrices.jpg)

**3D you can turn.** Five labs draw their idea in 3D: loss surfaces you can turn and press flat into a contour map, three optimizers walking one ravine, a training run as a block of GPUs, and words as points in space. Drag to turn any of them.

![The slopes and gradients lab with its loss surface drawn in 3D](docs/screenshots/surface-3d.jpg)

**Neural networks lab.** Every parameter is a knob you can turn. Tune two by hand, then seven, then watch training turn them all at once, and count how many a real model has.

![The neural networks lab, with a turn hint on every knob](docs/screenshots/neural-networks.jpg)

**AGI and superintelligence lab.** Place real systems on a two-axis map where AGI and ASI are named cells, see one set of test scores give three answers to "is it AGI?", and run a small model of an intelligence explosion to see which assumptions make it run away.

![The AGI and superintelligence lab, with the feedback loop racing off the chart](docs/screenshots/agi-superintelligence.jpg)

**Attention lab.** Click a word and see which other words it looks at. This one runs a real small transformer right in the app.

![The attention lab](docs/screenshots/attention.jpg)

**Backpropagation lab, in dark theme.** Step through the forward pass and then follow the gradients backward, one calculation at a time.

![The backpropagation lab in dark theme](docs/screenshots/backpropagation-dark.jpg)

**Train one from scratch.** Pick some text, a model size, and a training recipe. The model retrains on every change, so you can watch the loss fall and the samples get better.

![The train-from-scratch lab](docs/screenshots/train-tiny-lm.jpg)

**Optimizers lab.** Train the same tiny model with SGD, momentum, AdamW and Muon on the same batches, then compare how far each one brings the loss down.

![The optimizers lab](docs/screenshots/optimizers.jpg)

**Connections map.** See how all 62 labs link together. Pick one to see what it builds on and what it leads to.

![The connections map](docs/screenshots/connections.jpg)

**Simple, Plain or Standard.** The welcome tour shows the same idea written all three ways, so you can pick the one that suits you.

![Choosing between Simple, Plain and Standard explanations](docs/screenshots/explanation-modes.jpg)

## Features

- **62 interactive labs.** Each lab is split into a few short steps with a "Try this" hint, so you always know what to do next.
- **Three ways to read.** Simple mode uses short sentences an 8th grader can follow. Plain mode uses everyday words. Standard mode uses the proper technical terms. Switch at any time from the top bar.
- **3D pictures you can turn.** Loss surfaces, a ravine with three optimizers on it, a block of GPUs and a cloud of words are drawn in 3D where a flat picture would hide the shape. Each one also has a flat view or the numbers beside it.
- **Real models where it matters.** The attention lab runs a small trained transformer in the app. The training labs train a tiny language model live while you watch.
- **Checkpoints.** Short quizzes at the end of each lab to check what stuck.
- **Progress and bookmarks.** Your progress is saved, and the Learn panel remembers where you stopped reading in each lab. Bookmark any section to come back to it later, or copy a link that opens the lab exactly as you left it.
- **Search everything.** Press `Cmd+K` on Mac or `Ctrl+K` on Windows and Linux to search labs, lessons, glossary terms, and settings.
- **AI guide with threads, tools, and sources.** A full chat panel, not a popover: threads you can rename, branch, and revisit; streaming replies you can stop or retry; tool calls shown as cards; and answers that cite the web pages they came from. It can search the web, read a page, search this guide, and open a lab for you. Any provider works — pick one of the presets or point it at any OpenAI-compatible endpoint — and the model list is fetched for you. On the desktop app you can also run a small model locally or connect Model Context Protocol servers.
- **Course studio.** Describe a course in the chat panel and the AI builds it through the same rules the built-in labs follow: an outline you confirm, references checked against Crossref, Semantic Scholar and OpenAlex, lessons written at each reading level, an interactive lab that runs in the sandbox, and a checkpoint. Every step is validated; nothing is installed until it passes the same checks a hand-written lab must pass.
- **My courses.** A validated course becomes a real lab you can open, read, play, complete, bookmark, and search — listed under "My courses", exportable and importable as a zip, and removable with its progress.
- **Export as source.** A good AI-built course can be compiled into real `src/modules/<slug>/` files that pass `npm run check` unchanged, so it can become a built-in lab in the next release.
- **Built to be easy on everyone.** Light and dark themes, seven text sizes, high contrast, color-blind friendly palettes, reduced motion, keyboard support, and read-aloud.
- **Private and offline.** No account and no tracking. Lessons work without the internet, and your data stays on your computer.

## Getting started

The quickest way to try Discover AI is to open [fazmin.github.io/AILearningGuide](https://fazmin.github.io/AILearningGuide/) in your browser. All the labs and lessons work there.

To install the desktop app, download it from the [latest release](https://github.com/Fazmin/AILearningGuide/releases/latest). Get the `.dmg` for macOS, the `-setup.exe` or `.msi` for Windows, or the `.AppImage`, `.deb`, or `.rpm` for Linux. The app isn't signed yet, so your computer will warn you the first time you open it. On a Mac, go to **System Settings > Privacy & Security** and click **Open Anyway**. On Windows, click **More info**, then **Run anyway**.

To run it on your own computer, you can use the web version or the desktop app. The desktop app gives you everything, including the local AI guide.

### What you need

- [Node.js](https://nodejs.org/) version 20.19 or newer (version 22 or newer is best)
- [Git](https://git-scm.com/)
- For the desktop app only: Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system

### Option 1: Run the web version

```sh
git clone https://github.com/Fazmin/AILearningGuide.git
cd AILearningGuide
npm install
npm run dev
```

Then open [http://localhost:1420](http://localhost:1420) in your browser.

All the labs and lessons work here. The local AI guide and safe storage for API keys only work in the desktop app.

### Option 2: Run the desktop app

First install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system. Then:

```sh
git clone https://github.com/Fazmin/AILearningGuide.git
cd AILearningGuide
npm install
npm run tauri dev
```

The first run takes a few minutes because Rust has to compile everything. After that it starts much faster.

### Build an installer

To make an app you can install and share:

```sh
npm run tauri build
```

You'll find the result in `src-tauri/target/release/bundle/`.

## How to use it

1. **Pick a reading mode.** The welcome tour asks if you want Simple, Plain or Standard. You can change it any time with the switch at the top.
2. **Open a lab.** Start at lab 1 from the home screen, or pick any lab from the sidebar.
3. **Follow the steps.** Each lab has a few steps at the bottom. Read the "Try this" hint, play with the controls, and see what happens.
4. **Read along.** The Learn panel on the right explains what you're seeing. Use the contents bar at its top to jump between sections, bookmark the ones you want to come back to, and open the Glossary to look up key words, or use "Read out loud" to listen instead.
5. **Check yourself.** Take the checkpoint at the end, then click "Mark complete".
6. **See the big picture.** Open "Connections" in the sidebar to see how the labs fit together and what to learn next.

### Setting up the AI guide (optional)

Open **Settings** in the desktop app.

- **Local model.** One click downloads a small open model (Qwen3.5 2B, about 1.3 GB) and the llama.cpp engine to run it. Both files are checked before they run. After that the guide works fully offline and nothing you type leaves your computer.
- **AI connection.** Pick a provider — OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Groq, Together, Mistral, xAI, Ollama, LM Studio, or any OpenAI-compatible endpoint — enter a key if it needs one, and the model list is fetched for you. Three slots let you use different models for chat, course generation, and review. On the desktop app keys live in your system's keychain; in the browser they stay in this browser's local storage, which the settings page says out loud.
- **Web search.** Add a Tavily, Brave, Exa, or SearXNG key and the guide can search the web and read pages, citing what it used.
- **MCP servers** (desktop app only). Connect Model Context Protocol servers; their tools appear in the chat with an approval prompt.

Once it's set up, open the guide from any lab — it knows which lab you're on and what you're looking at — or from the learning map for general questions. The **Studio** tab in the panel is where you build a course; **Settings → My courses** is where you install, export, or remove one.

## For developers

### Project layout

```text
src/
  components/      the app shell: home, sidebar, settings, lab frame
  modules/<lab>/   one folder per lab: the interactive, lessons, and checkpoint
  module-sdk/      shared building blocks the labs use (charts, the tiny trainable model)
  model-runtime/   runs the small ONNX models in a background worker
  store/           saved settings, progress, and bookmarks
  chat/            the chat panel: threads, composer, message parts, tools, providers
  course-studio/   the course pipeline: outline, research, content, lab, checkpoint, the studio UI
  user-courses/    install, registry merge, search, cascade, zip transfer, export-as-source
  sandbox/         the double-iframe sandbox that runs AI-generated labs
  platform/        the one seam between app code and the Tauri runtime (Web and Desktop adapters)
  lib/course-validator/  the rules a course must pass, shared by built-ins and generated courses
src-tauri/         the desktop side (Rust): database, keychain, local AI setup
models/            Python scripts that train and export the small teaching models
scripts/           checks, search index builder, the new lab generator, and the course exporter
docs/              how the app is built and how labs and lessons are written
docs/screenshots/  images used in this README
```

### Run the checks

```sh
npm run check
cd src-tauri && cargo test
```

`npm run check` checks every lab's files and content, the reading level of the Simple and Plain lessons, the search index, the license list, the model files, types, and the tests. It needs `python3` for the model file check.

A GitHub Actions workflow runs both suites on every push and pull request: the frontend checks and tests on Ubuntu, and `cargo test` on a Windows runner (the Rust tests need the MSVC toolchain). Three upstream test files assert numbers that only hold on the original author's machine; they run as an informational step so they never hide a real regression.

### Add a new lab

```sh
npm run new:module -- my-new-lab
npm run check:modules
```

This creates a new folder in `src/modules/` with everything a lab needs. The app finds it on its own, so you don't have to register it anywhere. Read [MODULE_AUTHORING.md](docs/MODULE_AUTHORING.md) for how labs work and [CONTENT_STYLE_GUIDE.md](docs/CONTENT_STYLE_GUIDE.md) for how the lessons are written.

Or build one with the AI: open the guide's **Studio** tab, describe the course, confirm the outline, and install it under "My courses". When it is good enough to ship, **Settings → My courses → Export as source** writes the same files `new:module` would, in the shape `check:modules` requires. [EXPORTING_A_COURSE.md](docs/EXPORTING_A_COURSE.md) has the procedure.

### Retrain the teaching models

You don't need to do this to run the app. The trained models are already included. If you want to rebuild them yourself, see [models/README.md](models/README.md) and [models/MODEL_CARD.md](models/MODEL_CARD.md).

### More details

[ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit together.
[SANDBOX_SPIKE.md](docs/SANDBOX_SPIKE.md) records how the sandbox that runs AI-generated labs was verified in each browser.

### Built with

- [Tauri 2](https://tauri.app/) and Rust for the desktop app
- [React](https://react.dev/), TypeScript, and [Vite](https://vite.dev/) for the interface
- [MDX](https://mdxjs.com/) for the lessons
- [three.js](https://threejs.org/) for the 3D pictures
- [ONNX Runtime Web](https://onnxruntime.ai/) for running the small models
- [llama.cpp](https://github.com/ggml-org/llama.cpp) for the optional local AI guide
- SQLite for saving your progress

## Contributing

Ideas, bug reports, and fixes are all welcome, and you don't need to be an AI expert to help. Pointing out a lesson that didn't make sense to you is one of the most useful things you can do.

- Found a bug or a mistake in a lesson? [Open an issue](https://github.com/Fazmin/AILearningGuide/issues) and tell me which lab and what you saw.
- Want to fix something? Fork the repo, make your change on a new branch, run `npm run check`, and open a pull request.
- Want to add a lab? Please open an issue first so we can talk about it.

[CONTRIBUTING.md](CONTRIBUTING.md) has the details: how to set up, which checks to run, and how lessons and labs are written.

## License

Discover AI is released under the [MIT License](LICENSE). You're free to use it, change it, and share it.

The app also uses open source libraries, fonts, models, and datasets that have their own licenses. You can see the full list inside the app under **Settings > About**.

## Thanks

Thanks to everyone who builds and shares open tools, models, and datasets. This project would not exist without them.

## Cite this project

If you use Discover AI in your work, teaching, or writing, you can use this reference:

```bibtex
@software{discover_ai_2026,
  title  = {Discover AI: A Learning Guide},
  author = {{Discover AI contributors}},
  year   = {2026},
  url    = {https://github.com/Fazmin/AILearningGuide},
  note   = {An interactive desktop app for learning how modern AI works}
}
```
