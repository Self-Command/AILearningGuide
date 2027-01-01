import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Info,
  MessageCircle,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Waypoints,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { LabScene, ModuleState } from "@app/module-sdk";
import { CardInfoProvider, checkpointQuestions } from "@app/module-sdk";
import type { RegisteredModule } from "@app/modules/registry";
import { sceneState } from "@app/lib/lab-scenes";
import type { LearnEntry } from "@app/lib/learn-sections";
import { encodeState } from "@app/lib/math";
import { useAppStore } from "@app/store/app-store";
import { useChatStore } from "@app/store/chat-store";
import { checkpointTally } from "@app/store/checkpoint-progress";
import { BookmarksPanel } from "./BookmarksPanel";
import { LabSceneBanner } from "./LabSceneBanner";
import { LearnPanel } from "./LearnPanel";
import { PrerequisiteBar } from "./PrerequisiteBar";
import { IconButton } from "./IconButton";
import { useDismiss } from "./useDismiss";

/** A lab scene on show, with the reader's own setup from before the first one. */
interface ShownScene {
  scene: LabScene;
  section: string;
  before: { state: ModuleState; step: number };
}

/** Below this width the Learn panel is laid over the lab instead of beside it (styles.css). */
const LEARN_OVERLAY_QUERY = "(max-width: 1050px)";


/**
 * The lab's one-sentence summary. It sits behind a button beside the title so the header stays one
 * row; while closed it is still in the page for screen readers, straight after the heading.
 */
function ModuleAbout({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  return (
    <span className="module-about" ref={ref} data-open={open ? "" : undefined}>
      <button
        type="button"
        className="module-about__trigger"
        aria-label="What this lab covers"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Info />
      </button>
      <p className="module-about__text" id={id}>{text}</p>
    </span>
  );
}

function ShareToast({ text }: { text: string }) {
  return <div className="share-toast" role="status"><Check />{text}</div>;
}

export function ModuleWorkspace({ module }: { module: RegisteredModule }) {
  const store = useAppStore();
  const progress = store.progress[module.id];
  const currentStep = Math.min(progress?.currentStep ?? 0, module.steps.length - 1);
  const stepInstruction =
    module.stepInstructions[currentStep] ??
    `Use the interactive to ${module.steps[currentStep].toLowerCase()}, then compare what changed.`;
  const currentState = useMemo(
    () => ({ ...module.initialState, ...(store.moduleStates[module.id] ?? {}) }),
    [module, store.moduleStates],
  );
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  // The section the Learn panel is showing, so the bookmarks panel can offer to save it.
  const [learnSection, setLearnSection] = useState<LearnEntry | null>(null);
  const bookmarksButtonRef = useRef<HTMLButtonElement>(null);
  const hasBookmarks = store.bookmarks.some((bookmark) => bookmark.moduleId === module.id);
  const [toast, setToast] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const exploreScrollRef = useRef<HTMLDivElement>(null);
  const [shownScene, setShownScene] = useState<ShownScene | null>(null);
  const sceneBannerRef = useRef<HTMLDivElement>(null);
  const pendingLabFrame = useRef(0);
  const checkpointTotal = checkpointQuestions(module).length;
  const checkpointTallyNow = checkpointTally(progress?.checkpointResults, checkpointTotal);
  const checkpointBadge =
    checkpointTallyNow.correct > 0
      ? {
          complete: checkpointTallyNow.correct === checkpointTotal,
          label: checkpointTotal > 1 ? `${checkpointTallyNow.correct}/${checkpointTotal}` : "",
        }
      : null;
  const aiGuideReady = store.localModelReady || store.provider !== "none";

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const root = exploreScrollRef.current;
      if (!root) return;
      const target = Array.from(root.querySelectorAll<HTMLElement>("*")).find(
        (element) =>
          window
            .getComputedStyle(element)
            .getPropertyValue("--lesson-step-target")
            .trim() === "1",
      );
      if (!target) return;
      const rootRect = root.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const isOutsideView =
        targetRect.top < rootRect.top + 12 ||
        targetRect.bottom > rootRect.bottom - 12;
      if (isOutsideView) {
        target.scrollIntoView({
          behavior: store.reducedMotion ? "auto" : "smooth",
          block: "center",
          inline: "nearest",
        });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentStep, module.id, store.reducedMotion]);

  /** Scroll a lab card into view and flash it; false when the lab is not showing that card. */
  const revealSurface = useCallback((label: string, block: ScrollLogicalPosition) => {
    const target = exploreScrollRef.current?.querySelector<HTMLElement>(`[data-lab-surface="${CSS.escape(label)}"]`);
    if (!target) return false;
    target.dataset.searchHit = "true";
    target.scrollIntoView({
      behavior: useAppStore.getState().reducedMotion ? "auto" : "smooth",
      block,
      inline: "nearest",
    });
    window.setTimeout(() => {
      delete target.dataset.searchHit;
    }, 1600);
    return true;
  }, []);

  useEffect(() => {
    if (store.searchFocus?.kind !== "card" || store.searchFocus.moduleId !== module.id) return;
    const label = store.searchFocus.label;
    const frame = window.requestAnimationFrame(() => {
      if (revealSurface(label, "center")) {
        store.setSearchFocus(null);
        return;
      }
      // A lab that shows one step's cards at a time may have this card on another step. A lab scene
      // that points at the card says which; moving there re-runs this effect, which then finds it.
      const step = module.scenes.find((scene) => scene.focus === label && scene.step !== undefined)?.step;
      if (step !== undefined && step !== currentStep) store.setCurrentStep(module.id, step);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentStep, module.id, module.scenes, revealSurface, store.searchFocus, store.setSearchFocus, store.setCurrentStep]);

  /**
   * Move the lab to a step and a state. Labs that follow the step reset their own stage when it changes
   * (attention, backpropagation), so the state goes in a frame after that has happened, and the card is
   * revealed a frame after the lab has drawn it. The state replaces the stored one rather than merging
   * into it, so keys outside `initialState` (diffusion's chosen model, attention's edits) cannot carry
   * a reader's old setting into a scene.
   */
  const applyLab = useCallback(
    (step: number | undefined, state: ModuleState, focus?: string) => {
      const { setCurrentStep, replaceModuleState } = useAppStore.getState();
      window.cancelAnimationFrame(pendingLabFrame.current);
      if (step !== undefined) setCurrentStep(module.id, Math.min(Math.max(0, step), module.steps.length - 1));
      pendingLabFrame.current = window.requestAnimationFrame(() => {
        pendingLabFrame.current = window.requestAnimationFrame(() => {
          replaceModuleState(module.id, state);
          if (!focus) return;
          pendingLabFrame.current = window.requestAnimationFrame(() => revealSurface(focus, "start"));
        });
      });
    },
    [module.id, module.steps.length, revealSurface],
  );

  useEffect(() => () => window.cancelAnimationFrame(pendingLabFrame.current), []);

  const showScene = useCallback(
    (scene: LabScene, section: string) => {
      const app = useAppStore.getState();
      const before = {
        state: { ...module.initialState, ...(app.moduleStates[module.id] ?? {}) },
        step: Math.min(app.progress[module.id]?.currentStep ?? 0, module.steps.length - 1),
      };
      // Keep the setup from before the first scene, so a chain of scenes still leads back to it.
      setShownScene((shown) => ({ scene, section, before: shown?.before ?? before }));
      // The lab has to be visible: leave the wide reading view, and over a narrow window step aside.
      const overlaid = window.matchMedia(LEARN_OVERLAY_QUERY).matches;
      if (overlaid) app.setLearnOpen(false);
      else if (app.learnExpanded) app.setLearnExpanded(false);
      applyLab(scene.step, sceneState(module.initialState, scene), scene.focus);
      if (overlaid) window.requestAnimationFrame(() => sceneBannerRef.current?.focus());
    },
    [applyLab, module],
  );

  const restoreLab = () => {
    if (shownScene) applyLab(shownScene.before.step, shownScene.before.state);
    setShownScene(null);
  };

  const returnToReading = () => {
    if (!shownScene) return;
    store.setSearchFocus({ kind: "learn", moduleId: module.id, mode: store.mode, section: shownScene.section });
    store.setLearnOpen(true);
  };

  const share = async () => {
    const encoded = encodeState({
      module: module.slug,
      version: module.stateVersion,
      state: currentState,
    });
    const url = `${window.location.origin}${window.location.pathname}#/${module.slug}?state=${encoded}`;
    try {
      await navigator.clipboard.writeText(url);
      setToast("State link copied");
    } catch {
      setToast("Copy unavailable in this window");
    }
  };

  return (
    <main className="module-workspace" style={{ "--module-accent": module.accent } as React.CSSProperties}>
      <header className="module-header">
        <button type="button" className="module-back" aria-label="Learning map" onClick={() => store.setView("home")}>
          <ArrowLeft /><span>Learning map</span>
        </button>
        <div className="module-title">
          <span>Lab {String(module.order).padStart(2, "0")}</span>
          <h1>{module.title}</h1>
          <ModuleAbout text={module.tagline} />
        </div>
        <PrerequisiteBar module={module} />
        {/* Extras that show only while there is room. They are laid out from the right, most useful
            first, and whatever does not fit on the row wraps out of sight. */}
        <div className="module-header__more">
          <button type="button" className="module-fits" aria-label="Where this fits" onClick={() => store.openConnections(module.id)}>
            <Waypoints /><span>Where this fits</span>
          </button>
          <div className="module-meta">
            <span>{module.estimatedMinutes} min</span>
            <span>{module.steps.length} steps</span>
            {checkpointBadge && <span className={checkpointBadge.complete ? "is-passed" : ""}>{checkpointBadge.complete && <Check />} checkpoint {checkpointBadge.label}</span>}
          </div>
        </div>
        <div className="module-actions">
          <button
            type="button"
            className={`open-guide${aiGuideReady ? " is-ready" : ""}${store.chatOpen ? " is-open" : ""}`}
            aria-label={store.chatOpen ? "Close guide" : "Ask the guide"}
            aria-pressed={store.chatOpen}
            onClick={() => {
              if (store.chatOpen) {
                store.setChatOpen(false);
                return;
              }
              useChatStore.getState().setScoped(module.id);
              store.setChatOpen(true);
            }}
          >
            <MessageCircle /><span>{store.chatOpen ? "Close guide" : "Ask the guide"}</span>
          </button>
          <button
            type="button"
            className={`complete-action ${progress?.completed ? "is-complete" : ""}`}
            aria-label={progress?.completed ? "Completed" : "Mark complete"}
            aria-pressed={Boolean(progress?.completed)}
            onClick={() => store.toggleModuleComplete(module.id)}
          >
            {progress?.completed ? <Check /> : <Eye />}
            <span>{progress?.completed ? "Completed" : "Mark complete"}</span>
          </button>
          <IconButton
            label={store.learnOpen ? "Hide Learn panel" : "Show Learn panel"}
            tooltipAlign="end"
            className={`learn-toggle${store.learnOpen ? " is-active" : ""}`}
            aria-pressed={store.learnOpen}
            onClick={() => store.setLearnOpen(!store.learnOpen)}
          >
            {store.learnOpen ? <PanelRightClose /> : <PanelRightOpen />}
          </IconButton>
        </div>
      </header>

      <div className={`workspace-body ${store.learnOpen ? (store.learnExpanded ? "learn-is-expanded" : "") : "learn-is-closed"} ${store.chatOpen ? "chat-is-open" : ""}`}>
        <section className="explore-region" aria-label={`Explore ${module.title}`}>
          <div className="lab-toolbar">
            <div className="lab-toolbar__steps">
              <IconButton
                label="Previous step"
                tooltipAlign="start"
                disabled={currentStep === 0}
                onClick={() => store.setCurrentStep(module.id, currentStep - 1)}
              ><ChevronLeft /></IconButton>
              <div className="step-dots" aria-label={`Step ${currentStep + 1} of ${module.steps.length}`}>
                {module.steps.map((step, index) => (
                  <button
                    type="button"
                    key={step}
                    aria-label={`Go to step ${index + 1}: ${step}`}
                    aria-current={index === currentStep ? "step" : undefined}
                    className={index === currentStep ? "is-current" : index < currentStep ? "is-done" : ""}
                    onClick={() => store.setCurrentStep(module.id, index)}
                  ><i /><span>{step}</span></button>
                ))}
              </div>
              <IconButton
                label="Next step"
                disabled={currentStep === module.steps.length - 1}
                onClick={() => store.setCurrentStep(module.id, currentStep + 1)}
              ><ChevronRight /></IconButton>
              <span className="lab-toolbar__count" aria-hidden="true">{currentStep + 1} / {module.steps.length}</span>
            </div>
            <div className="lab-toolbar__tools" role="group" aria-label="Lab tools">
              <IconButton label="Reset interactive" onClick={() => {
                window.cancelAnimationFrame(pendingLabFrame.current);
                setShownScene(null);
                store.resetModuleState(module.id, module.initialState);
                setToast("Interactive reset");
              }}><RotateCcw /></IconButton>
              <IconButton
                ref={bookmarksButtonRef}
                label="Bookmarks"
                className={bookmarksOpen ? "is-active" : ""}
                aria-expanded={bookmarksOpen}
                onClick={() => setBookmarksOpen(!bookmarksOpen)}
              >
                {hasBookmarks ? <BookmarkCheck /> : <Bookmark />}
              </IconButton>
              <IconButton label="Copy a link to this state" tooltipAlign="end" onClick={() => void share()}><Copy /></IconButton>
            </div>
          </div>
          <div className="step-instruction" key={`${module.id}-${currentStep}`} aria-live="polite">
            <span className="step-instruction__badge">Try this</span>
            <div className="step-instruction__body">
              <strong className="step-instruction__step">
                Step {currentStep + 1} of {module.steps.length} · {module.steps[currentStep]}
              </strong>
              <p>{stepInstruction}</p>
            </div>
            {currentStep < module.steps.length - 1 && (
              <button
                type="button"
                className="step-instruction__next"
                onClick={() => store.setCurrentStep(module.id, currentStep + 1)}
              >
                <span>Next step</span>
                <ArrowRight />
              </button>
            )}
          </div>
          <div
            ref={exploreScrollRef}
            className="explore-scroll"
            data-module={module.slug}
            data-current-step={currentStep}
          >
            <CardInfoProvider
              value={module.cardInfo}
              focusLabel={
                store.searchFocus?.kind === "card" && store.searchFocus.moduleId === module.id
                  ? store.searchFocus.label
                  : null
              }
            >
              <module.Explore
                state={currentState}
                setState={(patch) => store.setModuleState(module.id, patch)}
                currentStep={currentStep}
                steps={module.steps}
                goToStep={(index) => store.setCurrentStep(module.id, index)}
                mode={store.mode}
                narrate={(message) => {
                  if (store.verboseNarration) setAnnouncement(message);
                }}
              />
            </CardInfoProvider>
          </div>
          {shownScene && (
            <LabSceneBanner
              ref={sceneBannerRef}
              scene={shownScene.scene}
              section={shownScene.section}
              learnClosed={!store.learnOpen}
              onRestore={restoreLab}
              onReturnToReading={returnToReading}
              onDismiss={() => setShownScene(null)}
            />
          )}
          {/* Opens under the lab toolbar's Bookmarks button, so it lives in the lab column. */}
          {bookmarksOpen && (
            <BookmarksPanel
              module={module}
              section={store.learnOpen ? learnSection : null}
              onClose={() => {
                setBookmarksOpen(false);
                bookmarksButtonRef.current?.focus();
              }}
            />
          )}
        </section>

        {store.learnOpen && (
          <>
            <div
              className="learn-overlay-scrim"
              aria-hidden="true"
              onClick={() => store.setLearnOpen(false)}
            />
            <LearnPanel
              module={module}
              onSectionChange={setLearnSection}
              activeSceneId={shownScene?.scene.id ?? null}
              onShowScene={showScene}
            />
          </>
        )}
      </div>

      {toast && <ShareToast text={toast} />}
      <div className="sr-only" aria-live="polite">{announcement}</div>
    </main>
  );
}
