# AI Guide & Course Studio — 设计文档

日期：2026-12-31 · 状态：待批准 · 范围：Discover AI v0.2.4 二开

**平台优先级（用户裁定）：Web UI 是主产品，浏览器与桌面端功能必须全部完整。** 架构因此采用"TypeScript 核心优先，Rust 为桌面增强层"（见 §5.0）。

## 1. 意图

把 Discover AI 从"62 门固定课程的离线阅读器"升级为两件事：

1. **企业级 AI 助手**：一个真正的聊天产品——多线程、多厂商、联网、可调用工具、能理解当前课程上下文，而不是现在那个每个 lab 一个固定会话、只写不读的浮层。
2. **课程工坊**：用户用自然语言描述需求，AI 按**本项目现有的课程规范**生成一门可学习、可交互、可测验的课程，并进入现有的学习路径、进度、书签、搜索体系。

两条硬约束贯穿全文，任何设计点与之冲突即否决：

• **不变量 A：内置 62 门课程的渲染与机制零改动。** `src/modules/registry.ts` 的 glob 发现、`@mdx-js/rollup` 编译、`LearnPanel` 的 MDX 渲染、`styles.css` 的步骤高亮钩子、打包的搜索索引，对内置课程走的仍是同一条代码路径。
• **不变量 B：课程规范是唯一质量标准。** `docs/MODULE_AUTHORING.md`、`docs/CONTENT_STYLE_GUIDE.md`、`scripts/check-modules.mjs`、`scripts/readability.mjs`、`src/modules/registry.test.ts` 的规则原文保留；AI 课程必须通过这些规则的**等价校验**，不设降级标准。

### 第一原则：不自己发明

每个功能模块必须指向一个已验证的成熟开源实现，移植或照着重写；本文档为每个模块标注移植源与许可证。没有成熟实现的部分才自行设计，并说明原因。

## 2. 目标、非目标、反目标

**目标**

• Chat UI 达到现代 AI 产品的完整度（对标 ChatGPT / Claude / LibreChat）：线程管理、流式、停止/重试/编辑/分支、附件、工具调用可视化、来源引用、反馈、快捷键、无障碍。
• 任意厂商接入：预设多厂商 + 自动发现模型 + 自定义 Base URL + 自定义请求头 + 能力探测与降级。
• 联网：搜索与网页阅读作为模型可调用的工具，结果可溯源。
• 课程生成：分阶段、可审核、可校验、可修复；生成的课程与内置课程在学习路径中行为一致。
• 交互式 lab：AI 可写 React/JSX，经浏览器内打包后在沙箱中运行，可使用 `module-sdk` 的全部能力。
• 安全：API key 不进 WebView；父页 CSP 不加 `unsafe-eval`；沙箱无外联、无导航、可终止。

**非目标（本期不做）**

• 多用户账号、团队协作、云端同步。
• 课程市场或分享平台（导出 zip 给他人手动导入即可）。
• 本地小模型做课程生成（Qwen 2B 的 500 token 上限和无历史上下文无法产出三模式长文；保留做问答）。
• 训练或微调模型。

**反目标（做成了也算失败）**

• 任何一门内置课程在新版本里渲染、进度、书签、搜索、分享链接行为发生变化。
• AI 生成的课程绕过 `check-modules` 等价校验"先上线再说"。
• 为了沙箱给父页 CSP 加 `'unsafe-eval'`，或给 iframe 加 `allow-same-origin`。
• API key 以任何形式出现在前端 bundle、localStorage、日志或导出文件中。

## 3. 现状（已核实）

| 区域 | 现状 | 文件 |
|---|---|---|
| 侧栏 chat | 名为侧栏实为 lab 内浮层；单会话、固定 id `guide-${module.id}`；历史只写不读；无停止/重试/复制/分支；建议按钮固定 3 个；云端带最近 8 条历史，本地模型无历史 | `src/components/ModuleWorkspace.tsx:58-330` |
| 云端后端 | Rust 侧 `reqwest` + SSE，支持 OpenAI（含 Responses 回退）/Anthropic/Google/兼容端点；90 s 超时；回复上限 4000 token；模型列表只取 `id`；`src/lib/cloud-providers.ts:269` 有一处前端直连 `fetch` | `src-tauri/src/cloud_providers.rs`、`src/lib/cloud-providers.ts` |
| 本地后端 | Qwen3.5-2B Q4_K_M，`max_tokens=500`，无历史，thinking 关闭 | `src-tauri/src/local_ai.rs:882` |
| 持久化 | SQLite：`chat_sessions`/`chat_messages` 已有表，前端未读取；`module_id` 为开放字符串 | `src-tauri/migrations/001_initial.sql` |
| 安全 | CSP `connect-src` 硬编码三家域名；无 fs/dialog 插件；capabilities 仅 `core:default` + 窗口权限 | `src-tauri/tauri.conf.json:31`、`src-tauri/capabilities/default.json` |
| 课程机制 | 62 模块；`ModuleDefinition` 接口；MDX 构建期编译；`registry.ts` 启动即校验 id/order 唯一；`check-modules.mjs` 正则读源码；`registry.test.ts` 敌意状态渲染 | `src/module-sdk/types.ts`、`src/modules/registry.ts`、`scripts/check-modules.mjs` |
| MDX 实际用法 | 186 个 MDX 文件：零 JSX 组件、零 import/export、零 HTML 标签、零表格；`{` 仅出现在行内代码中 | 已全文扫描 |
| 搜索 | 构建期 `content-index.json` → `resources/content-index.sqlite`（FTS5，只读）；桌面查打包库，Web 查打包 JSON | `scripts/index-search.mjs`、`src-tauri/src/search_index.rs`、`src-tauri/src/lib.rs:107` |
| `module-sdk` 依赖 | React + `d3-shape` + 纯 TS；对 `three`/`onnxruntime` 零依赖（3D 与 ONNX 走独立入口） | `src/module-sdk/index.ts` |

## 4. 方案对比（已选定加粗）

### 4.1 Chat UI 实现路线

| 方案 | 代价 | 结论 |
|---|---|---|
| 在现有 `GuidePanel` 上继续加功能 | 零依赖；但线程、分支、工具卡片、a11y 全要手写，与成熟产品差距会持续扩大 | 否 |
| **assistant-ui 原语 + 自写样式层** | 新增 MIT 依赖；需要写 external-store runtime 适配 Rust 后端 | **选** |
| 直接用 LobeChat / Cherry Studio 的 UI 代码 | 功能最全 | 否：许可证（LobeHub 社区许可 / AGPL-3.0）不允许衍生分发 |

### 4.2 LLM 调用层

| 方案 | 代价 | 结论 |
|---|---|---|
| 纯前端 AI SDK 直连厂商，桌面版也走前端 | 一份代码；但桌面版 key 进 WebView，且 Tauri CSP `connect-src` 编译期写死，自定义 Base URL 必被拦截 | 否 |
| **TS 核心 + `PlatformAdapter`：Web 直连厂商，桌面经 Rust 代理** | 多一层接口与两份 adapter | **选** |
| 纯 Rust，前端手写流式状态机 | 可行 | 否：Web 端无 Rust，不可用；且放弃 AI SDK 的工具循环与 provider registry |

### 4.3 用户课程的交互渲染

| 方案 | 结论 |
|---|---|
| AI 生成 TSX → `eval`/`new Function` | 否：违反反目标 |
| E2B / WebContainers / Sandpack | 否：分别不可离线 / 仅 Chromium 且商业许可受限 / 依赖私有 CDN |
| 声明式 DSL（JSON → 组件目录） | 安全最优，但表达力受限 |
| **esbuild-wasm 浏览器内打包 React/JSX → 双层沙箱 iframe** | 表达力最强，离线可用，三家开源项目独立验证 |

用户已明确"功能越强越全越好"，故选**代码沙箱**路线；声明式 DSL 作为沙箱不可用时的降级渲染。

### 4.4 课程正文渲染

内置课程用编译后的 MDX；用户课程用 `react-markdown` + `remark-gfm`（已是生产依赖）+ `remark-frontmatter`，`h2`/`h3` 映射到现有 `LearnHeading`。已验证内置 MDX 对 MDX 专有特性零依赖，因此两条路径对读者无差异。

## 5. 架构

```
共享核心（TypeScript，Web 与桌面同一份代码）
├─ Chat 侧栏 ─ assistant-ui 原语 ─ useChat 状态机（AI SDK v7）
├─ 课程工坊：schema(zod) → 结构化输出(降级链) → validateCourse → 修复 → 安装
├─ 学习界面：内置课程（原路径，零改动）⊕ 用户课程（react-markdown + 沙箱）
├─ 沙箱：esbuild-wasm 打包 → 双层 srcdoc iframe → MessageChannel RPC
└─ PlatformAdapter（接口）
     ├─ WebAdapter（主）       直连厂商 · localStorage(key) · IndexedDB · 直连搜索/核验
     └─ DesktopAdapter（增强）  Rust genai 代理 · 钥匙串 · SQLite+文件 · 本地 Qwen · MCP(rmcp)
```

### 5.0 平台策略

• **平台适配按能力拆分为一组小接口**（2026-01-01 修订：原"单一 `PlatformAdapter`"会把窗口拖拽、TTS 与 LLM 传输混在一个 15+ 方法的接口里，故拆分）。每个接口由 `src/platform/` 下的工厂按运行环境返回 Web 或桌面实现；核心代码只依赖接口。
  • 阶段 2 定义并落地（收敛现有分叉）：
    • `SecretStore`：`set(provider, secret)` / `get(provider)` / `delete(provider)` / `has(provider)`。Web = `localStorage`（键名前缀 `secret:`）；桌面 = Rust `set_provider_secret` / `has_provider_secret` / `delete_provider_secret`（keychain）。
    • `SettingsSync`：`setSetting(key, value)` / `upsertProgress(record)`。Web = no-op（zustand persist 已覆盖）；桌面 = Rust `set_setting` / `upsert_module_progress`。
    • `LocalRuntime`：`isDesktop` / `localAiStatus()` / `localChat(request, onChunk)` / `installLocalAi()` 等本地模型操作 / `speak(text)` / `stopSpeaking()` / `searchContent(query, limit)`。Web：本地模型为 `null`，`speak` 走 Web Speech API，`searchContent` 走打包索引；桌面：走 Rust 命令。
    • `WindowChrome`：`startDragging()` / `toggleMaximize()` / `minimize()` / `close()` / `isNativeMacChrome()`。Web = no-op / `false`；桌面 = `@tauri-apps/api/window`。
  • 后续阶段按需新增（不在阶段 2 定义，避免凭空设计）：
    • `ChatTransport`（阶段 3）：`streamChat` / `listModels` / `probeCapabilities`。
    • `WebTools`（阶段 4）：`webSearch` / `readUrl` / `verifyReference`。
    • `CourseRepository`（阶段 5）：用户课程的读写与导入导出。
• 核心代码禁止直接出现 `window.__TAURI_INTERNALS__`；该判断只允许出现在 `src/platform/detect.ts` 一处。现有 8 处分叉（`app-store.ts`、`search/client.ts`、`lib/local-ai.ts`、`lib/speech.ts`、`CloudProviderSettings.tsx`、`ModuleWorkspace.tsx`、`TitleBar.tsx`）在阶段 2 收敛到上述接口；`ChatTransport` 相关分叉（`ModuleWorkspace` 的 `cloud_chat` 调用）留到阶段 3 随 chat 重构一并处理。
• **Web 端威胁模型（用户须知，设置页明示）**：API key 存 `localStorage`，任何能在该浏览器执行脚本的扩展或 XSS 都能读取；桌面版存系统钥匙串。两端功能一致，安全强度不同。
• **Web 端 CORS 边界**：主流厂商 API 允许浏览器直连；自建网关若不返回 CORS 头则不可用，连接测试需给出明确提示并建议桌面版。
• **本地模型仅桌面端**（现状不变）。
• 模型发现、能力探测、错误分类、结构化输出降级链全部在 TS 实现（lobe-chat / open-webui 的做法），Rust 侧仅转发请求，不复制业务逻辑。

### 5.1 数据流：一次带工具的对话

1. 用户消息 → `useChat` → `invoke("chat_stream", { request, channel })`。
2. Web：AI SDK `streamText` 直连厂商，`stopWhen` 控制工具循环（≤ 10 步）。桌面：经 `DesktopAdapter` 转发到 Rust `genai`，`Channel<ChatEvent>` 推流。
3. 工具循环在 TS 核心执行（两端一致）：`web_search` / `read_url` / `verifyReference` 经 adapter 执行；`open_module` / `search_course` / `get_current_lab_state` 为客户端工具直接执行。
4. 前端渲染事件流：`text-delta` / `reasoning-delta` / `tool-call` / `tool-result` / `source` / `done` / `error`。
5. 完成后经 `courseRepository`/`chatRepository` 持久化（含 parts 结构）。

### 5.2 课程生成流水线

```
[0] 需求收集  → 主题 / 受众 / 先修 lab / 篇幅 / 是否联网
[1] Outline   → {slug, title, tagline, objectives, prerequisites, glossary, steps, stepInstructions, scenes 大纲, checkpoint 大纲, references}
        校验：prerequisites 存在且 order 更小；objectives 3–6；steps 非空；每个 objective 将有题
        ★ 人工确认点 A（大纲 + 引用列表）
[2] Research  → 联网补充事实；references 三方核验（Crossref → Semantic Scholar → OpenAlex）
        产出 verification: verified | mismatch | unverified，未核验项标红但不自动删除
[3] Content   → simple / plain / standard 三份正文（分三次调用）
        校验：readability 门禁；Try this / A common mix-up 标记；术语首现定义；三模式数字一致；## 结构
[4] Lab       → React/JSX 源码 + card-info + scenes
        校验：esbuild 打包通过；沙箱冒烟渲染；每张 LabSurface 有 card-info；每个 step 可达
[5] Checkpoint→ ≥3 题，每题绑定 objective
        校验：registry.test 的全部规则（选项互异、无"以上皆是"、正确项不系统性最长）
[6] 安装      → 写入 app_data_dir/courses/<id>/，合并进 registry，建立搜索索引
        ★ 人工确认点 B（整体预览：学习界面实跑一遍）
每阶段：zod 校验失败 → 把 issue 列表喂回模型重试 ≤2 次 → 仍失败标 needs-human，不静默跳过
```

### 5.3 校验等价性（不变量 B 的落地方式）

新建 `src/lib/course-validator/`，把 `check-modules.mjs`、`readability.mjs`、`registry.test.ts` 的规则改写为**对内存对象调用的纯函数** `validateCourse(course: CoursePackage): Issue[]`。内置课程通过一个适配器转换为 `CoursePackage` 后跑同一套校验。

**验收门禁：62 门内置课程必须全部通过 `validateCourse`。** 任何一门失败说明校验器与现有规则不等价，必须修校验器而不是放宽规则。

### 5.4 沙箱

• 双层 `srcdoc` iframe：外层 wrapper 由我们控制，CSP `frame-src 'none'` 阻断导航；内层运行 AI 代码。
• `sandbox="allow-scripts"`，不加 `allow-same-origin` / `allow-top-navigation` / `allow-popups`。
• 内层 CSP meta 前置：`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`。
• RPC：`MessageChannel` 握手 → 私有 port；`{v, type, id, cap, method, args}`；能力白名单；超时 5 s（训练类 30 s）；错误码 `CAP_DENIED | TIMEOUT | BAD_ARGS | BUSY | INTERNAL`。
• `module-sdk` 拆为 `pure`（纯函数，打成 IIFE 注入 iframe，含 `tiny-lm` 纯计算）与 `host`（React 组件与 ONNX/3D，宿主渲染，经 RPC 以占位 + 覆盖层方式嵌入）。
• 看门狗：iframe 心跳 1 s，宿主 3 s 未收到即销毁重建；重计算引导到宿主 Worker。
• **Spike 实测修正（2026-12-31，Chrome/Edge/Firefox）**：
  • 同一源下所有 `srcdoc` iframe 共享一个渲染进程，一个课件死循环会冻结页面上**全部**沙箱帧的心跳；宿主的看门狗必须按"整页重建"处理（今天已如此），spec 不得假设只有出问题的那一帧受影响。
  • Chromium 系：看门狗能在 3 s 内重建；Firefox：主线程冻结后页内看门狗**无法恢复**。阶段 5 必须为 Firefox 补一条页外监督路径（Tauri 侧窗口重载，或能在冻结主线程下存活 Worker/`SharedWorker` 计时器），否则 Firefox 用户的课件卡死后无法自愈。
  • 导航检测不能只依赖 wrapper 的第二次 `load` 计数：Firefox 的 `frame-src 'none'` 在导航发生前就拦截，宿主收不到 `navigated`。需在内层文档加 `beforeunload`/`unload` 钩子上报"导航尝试"，或把"导航尝试后心跳消失"视为导航。
  • WebSocket 阻断在 Firefox 下报 `NS_ERROR_CONTENT_BLOCKED` 而非 `blocked:websocket`；探针与日志解析需按"任意 CSP 拒绝"而非固定字串判定。
• 打包：`esbuild-wasm` 在浏览器内编译 JSX，依赖（react、react-dom、module-sdk pure）以随包 vendor 的 ESM 通过 importmap 提供，**不放行任何 CDN**。

### 5.5 多厂商与模型发现

• TS 侧 AI SDK provider registry 统一 OpenAI / Anthropic / Gemini / OpenRouter / DeepSeek / Groq / Together / Mistral / xAI / Ollama / LM Studio / 任意 OpenAI-compatible；桌面 adapter 下 Rust `genai 0.7.7` 作为代理实现。
• 模型发现：各厂商 `/models` 端点响应归一化为 `ModelInfo { id, displayName, contextWindow, maxOutput, inputModalities, supportsTools?, supportsStructuredOutput?, supportsReasoning?, pricing?, lifecycle? }`；Anthropic 分页；无 `/models` 的网关允许手填模型 ID。
• 能力探测：首次连接发最小请求，分类为 `strict-schema | schema | json-object | plain` 与 `tools | no-tools`，缓存到 provider 配置。
• 结构化输出降级链：`json_schema+strict` → `json_schema` → `json_object`（schema 写入提示词）→ 纯提示词；解析失败把 zod issues 喂回重试。
• 三槽位：对话 / 课程生成 / 评审，各自可选不同厂商模型；评审默认与生成不同厂商（规避自评偏差）。
• key：Web 存 `localStorage`（设置页明示风险）；桌面存 keychain（沿用 `KEYRING_SERVICE`）。`provider_config` 扩展 `extra_headers`、`capabilities` JSON，两端 schema 一致。
• 桌面 CSP `connect-src` 收紧为 `'self' ipc: http://ipc.localhost`（桌面所有外联经 Rust）；Web 端无 Tauri CSP 限制，由浏览器 CORS 约束。

### 5.6 联网

• `web_search`：Tavily 默认（1000 次/月免费）；Brave / Exa / SearXNG（自托管 URL）备选；key 进 keychain。
• 两端均直连搜索/阅读/核验 API（经 adapter）；桌面端可选配置为经 Rust 代理（用于企业代理环境）。
• `read_url`：Jina Reader 转 Markdown；备选 Rust `dom_smoothie` 本地正文抽取。
• 搜索结果作为 `source` part 渲染，可点击、可追溯到 URL。
• 引用核验走 Crossref / Semantic Scholar / OpenAlex，经 adapter 执行（Web 直连，桌面可选经 Rust 代理）。

### 5.7 用户课程存储与合并

`CourseRepository` 接口，两个实现：

• **Web**：IndexedDB（`idb` 封装），库 `discover-ai`，store `courses`（按 id）、`course-content`（三模式正文）、`chat-threads`、`chat-messages`；导出 = 浏览器下载 zip；导入 = `<input type=file>` 解析 zip。
• **桌面**：`app_data_dir()/courses/<course-id>/` 目录（结构同下）+ SQLite 索引；导出/导入经 `tauri-plugin-dialog` 选路径。

```
courses/<course-id>/
  course.json        # 元数据 + 大纲 + checkpoint + glossary + references(含 verification)
  content/{simple,plain,standard}.md
  lab/source.tsx
  card-info.json
  scenes.json
  provenance.json    # 模型/端点/schema 版本/校验结果/生成时间
```

• `id` 前缀 `user-`，`slug` 前缀 `u-`，`order` 从 1000 起，避免与内置课程冲突（`registry.ts:75` 的唯一性检查）。
• 新增分组 `"mine"`（标题"我的课程"）；`HomeScreen`/`Sidebar` 按现有方式遍历 `moduleGroups`，因此无需改它们的结构，只需在 `groups.ts` 追加一项并调整 `registry.test.ts` 的"每个分组非空"断言为"仅内置分组非空"。
• `LearnPanel` 的上一课/下一课只在同来源（内置/用户）内导航；`ConnectionsScreen` 的图改为响应式计算。
• 搜索：Web 端在内存中把用户课程文档（与 `search-documents.mjs` 同构）与打包索引合并后用 `MiniSearch`/现有 in-process 搜索；桌面端新增可写 `user-index.sqlite`（复用 `search_index.rs` schema），`search_content` 合并打包库与用户库。
• 导入导出：zip（已有 `zip` crate），`course.json` 含 `schema_version` 用于迁移。
• 删除课程时级联清理进度、书签、阅读位置、聊天会话。

### 5.8 导出为源码（反哺官方课程）

"导出为源码"把 `CoursePackage` 编译为 `src/modules/<slug>/` 下的 `module.ts`、三份 MDX、`Explore.tsx`（一行 `<CoursewareFrame source={...} />` 或把 JSX 原样输出）、`card-info.ts`、`scenes.ts`、`assets.json`。导出的课程走完整 `npm run check`，优质 AI 课程可成为官方课程。

## 6. 功能清单

### 6.1 Chat UI

• 全局右侧栏（首页、设置、课程页均可用）+ lab 内 scoped 模式（注入当前课/步骤/状态/选中段落）
• 线程列表：新建、重命名、置顶、删除、搜索、按课程筛选、最近更新排序
• 消息流：Markdown（代码块、表格、公式）、推理过程折叠、工具调用卡片（参数/结果/耗时/状态）、来源引用卡片、附件、进行中状态
• 操作：停止、重试、重新生成、编辑用户消息并分支（branch picker）、复制、导出 Markdown、点赞/点踩
• Composer：多行自动增高、`@` 引用课程/段落、`/` 斜杠命令、粘贴附件、Enter 发送 / Shift+Enter 换行、模型切换器、联网开关
• 快捷键、焦点管理、屏幕阅读器公告、200% 文字、减少动效
• 持久化：SQLite `chat_sessions`/`chat_messages` 扩展 `parts` JSON 与 `model`/`provider` 字段；启动时恢复最近线程

### 6.2 Provider 与模型

• 预设厂商 12 个 + 自定义端点；自动发现模型并显示上下文窗口/模态/价格
• 自定义 Base URL、额外请求头、超时、系统代理
• 连接测试、能力探测、模型手填、三槽位分工、每槽位默认模型可配
• 错误分类（借鉴 lobe `ErrorClassifier` 的分类法：鉴权 / 限流 / 配额 / 模型不存在 / 上下文超长 / 工具不支持 / 网络 / 服务端），用户可读提示

### 6.3 工具

• `web_search`、`read_url`、`search_course`（FTS）、`open_module`、`get_current_lab_state`、`course.*`（生成流水线）
• MCP 客户端（Rust `rmcp`，Streamable HTTP；stdio 需用户显式开启）
• 工具审批：写操作与打开外链需确认；工具白名单可在设置中开关

### 6.4 课程工坊

• 向导式 UI：需求表单 → 大纲编辑 → 引用核验面板 → 生成进度 → 预览 → 安装
• 大纲与正文可人工编辑后重新校验
• 生成日志与 provenance 可查看
• 重新生成某一节而不重做整门课
• 导入导出 zip、导出为源码

### 6.5 设置

• 新增 "AI 连接"（合并现 Cloud/Local 页）：厂商列表、密钥、模型、能力、三槽位
• 新增 "联网搜索"：引擎、密钥、SearXNG URL、域名白名单/黑名单
• 新增 "课程工坊"：默认生成模型、是否自动联网、是否要求引用核验
• 现有外观/无障碍/解释模式/数据页不变；导出学习数据时包含用户课程

## 7. 安全与隐私

• **Web**：key 存 `localStorage`，设置页明示"任何能在此浏览器执行脚本的扩展都可读取"；错误信息经 `redactSecret` 脱敏后再显示；厂商请求仅发往用户配置的域名。
• **桌面**：key 仅存 keychain；Rust 侧组装请求头；错误信息经 `redact_secret` 脱敏。
• 桌面父页 CSP 不加 `unsafe-eval`；`dangerousDisableAssetCspModification: ["script-src"]` 仅在 spike 证明必要时启用。
• 沙箱 CSP `connect-src 'none'`；外联一律经 RPC 由宿主代发并受白名单约束
• 用户课程在安装前跑沙箱冒烟测试；安装后首次打开有"由 AI 生成"标识
• 联网请求默认不带任何本地数据；搜索查询词在设置中可见可清除
• 导入的用户课程 zip 在解压与解析阶段做路径穿越、体积上限、schema 校验

## 8. 实施阶段

| 阶段 | 内容 | 验收 |
|---|---|---|
| 0 | 沙箱 spike | Chrome/Firefox/Safari + 三平台桌面：srcdoc + CSP meta + esbuild-wasm 打包的 hello-world 课件可运行、可终止、无外联 |
| 1 | `validateCourse` 抽取 | 62 门内置课程全部通过；新增纯函数测试 |
| 2 | `PlatformAdapter` 抽取 + 存储/密钥/搜索 adapter | 现有 8 处 `__TAURI_INTERNALS__` 分叉收敛；两端现有功能无回退 |
| 3 | Chat UI 重构 + 多会话持久化 | 现有问答无回退；线程/停止/重试/复制可用 |
| 4 | 多厂商接入 + 模型发现 + 能力探测（TS 核心，桌面经 Rust 代理） | Web 与桌面均可切换任意预设厂商、流式、错误可读 |
| 5 | 联网搜索 + 工具调用 + MCP（桌面） | 带来源回答；工具卡片可展开 |
| 6 | 课程工坊 + 沙箱渲染 + 用户课程区 | 两端各生成一门课并通过全部校验、进入学习路径 |
| 7 | 导出为源码 + 文档更新 | 导出的课程 `npm run check` 通过 |

阶段 0 与 1 并行；两者是后续工作的地基。阶段 2 必须先于 3，UI 从一开始就对着 adapter 接口写。

## 9. 移植源清单

| 模块 | 移植源 | 许可证 | 方式 |
|---|---|---|---|
| Chat 原语 | assistant-ui `packages/react/src/primitives/*` | MIT | 装包 |
| Provider 注册 / 工具循环 / 结构化输出 / MCP | Vercel AI SDK v7 | Apache-2.0 | 装包 |
| 模型发现算法、错误分类 | lobe-chat `packages/model-runtime/src/core/openaiCompatible/models.ts`、`src/errors` | 社区许可 | 借鉴算法，重写 |
| 多连接聚合、搜索 provider 抽象 | open-webui `utils/models.py`、`config.py`、`retrieval/web/utils.py` | 品牌条款 | Rust 重写 |
| 配置式端点 | LibreChat `librechat.example.yaml` | ISC | 借鉴结构 |
| 课程流水线、引用核验 | ClassBuild `src/prompts/*`、`services/academic/enrich.ts` | MIT | 借鉴流程 |
| 沙箱与 RPC | open-webui `ArtifactFrame.svelte`、`utils/csp.ts`；lobe-chat `HtmlView/document.ts`；Sandpack `iframe-protocol.ts` | 品牌条款 / 社区许可 / Apache-2.0 | 借鉴设计，重写 |
| 浏览器内打包 | Nutlope/llamacoder `lib/preview/bundle.ts`、`html.ts` | MIT | 移植 |
| Rust LLM 客户端 | rust-genai `genai` 0.7.7 | MIT/Apache | 装包 |
| Rust MCP | `rmcp` 3.17 | MIT | 装包 |
| 本地正文抽取 | `dom_smoothie` 0.20 | MIT | 装包 |
| 编辑器（课程源码查看/编辑） | `@uiw/react-codemirror` 4.25 | MIT | 装包 |

## 10. 待 spike 验证的假设

• 三平台 WebView 对 `srcdoc` 子文档继承父页 CSP（含 Tauri 注入的 nonce）的实际行为；若内联脚本被拦，启用 `dangerousDisableAssetCspModification: ["script-src"]` 并在父页显式声明 `script-src`。
• `esbuild-wasm` 在 WKWebView / WebKitGTK 下的 WASM 性能与体积可接受（首次加载 ≤ 2 s）。
• `MessageChannel` 端口可跨 `srcdoc` iframe transfer。

## 11. 已决事项（设计者裁定，可被推翻）

• **旧聊天记录**：现有 `guide-<module.id>` 会话迁移为线程列表中的历史线程，标题为"<课程名> guide"，`backend` 原样保留用于显示来源；不丢弃。
• **分支模型**：编辑用户消息并分支时**复制为新线程**，新线程记录 `parent_session_id` 与分叉点消息 id；`chat_messages` 保持线性。assistant-ui 的 branch picker 在线程内显示"从此消息分出的分支"，点击切换线程。这样不改 `list_chat_messages` 的排序语义。
• **配置迁移**：现有 `provider`/`provider_model`/`provider_base_url`（SQLite `settings` 与 zustand）迁入"对话"槽位；`provider_config` 表升级为按 `(provider, slot)` 一行；zustand 的 `provider` 字段保留为对话槽位的只读镜像，一个版本后删除。
• **无网络生成**：关闭联网时跳过 `[2] Research`，`references` 全部标 `unverified`，确认点 A 显示"未联网核验"提示；不阻断生成。
• **导出为源码**：导出器输出 `id`/`order` 的建议值并在 `provenance.json` 旁生成 `NEXT_STEPS.md`，要求人工分配 `order`；`id` 导出为 `module-<order>-<slug>` 形式，并在导出清单中注明"进度不随导出迁移"。
• **用户课程的步骤高亮**：`CoursePackage` 新增 `stepFocus: Array<{ step: number; surfaceLabel?: string; selector?: string }>`；运行时为用户课程注入通用样式 `[data-course-kind="user"][data-current-step="n"] [data-step-focus="n"]`，由 `CoursewareFrame` 把 `stepFocus` 写成每张卡的 `data-step-focus`。AI 只需为每步声明聚焦哪张卡。
• **AI 生成 CSS**：允许 AI 为 lab 生成 scoped CSS，经沙箱内 `<style>` 生效；内置课的 `.atn-*` 等模块 class 不对用户课开放。生成 prompt 明确只能用 SDK 组件、内联样式和沙箱内 CSS。
• **宿主渲染组件边界**：AI 代码**不能**提供 three.js 场景或任意宿主组件代码。可用宿主能力限定为：`Stage3D`（仅接受 `scene` 枚举中预置的场景名与 props）、`SurfaceStage`、`useTeachingTransformer`（固定模型）、ONNX 模型推理（固定资产）。宿主 Worker 只运行 SDK 固定函数，不运行 AI 代码。
• **`validateCourse` 的输入边界**：`CoursePackage` 携带 `Explore` 的**源码字符串**而非组件；校验器对源码做与 `collectModuleLabels` 等价的静态扫描（`LabSurface` 字面量 label），对 `stepFocus` 做与 CSS 钩子等价的"每步至少一个聚焦目标"检查；`slug === 文件夹名`、`assets.json` 存在等文件系统规则只在导出后由 `check-modules` 执行。`registry.test.ts` 的敌意状态/每步渲染测试对用户课程在**沙箱冒烟测试**中执行（阶段 5 的校验项），不纳入 `validateCourse` 纯函数。

## 12. 留给实现者

• 组件拆分与文件组织（建议 `src/chat/`、`src/course-studio/`、`src/sandbox/`、`src/lib/course-validator/`、`src-tauri/src/{llm,web_search,mcp,courses}.rs`）
• 校验器的具体数据结构
• 错误码到用户文案的映射表
• 沙箱覆盖层的几何同步实现
