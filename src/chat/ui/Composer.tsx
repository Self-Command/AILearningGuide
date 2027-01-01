import { Globe, SendHorizontal, Square } from "lucide-react";
import { ComposerPrimitive } from "@assistant-ui/react";
import { useThreadIsRunning } from "@assistant-ui/core/react";
import { useChatStore } from "@app/store/chat-store";
import "./threads.css";

export interface ComposerProps {
  /** Right-aligned slot for the model picker (Task 13 wires it from the panel). */
  picker?: React.ReactNode;
}

/** The message composer: Enter sends, Shift+Enter inserts a newline, Stop replaces Send while running. */
export function Composer({ picker }: ComposerProps = {}) {
  const running = useThreadIsRunning();
  const webSearch = useChatStore((state) => state.webSearch);
  const setWebSearch = useChatStore((state) => state.setWebSearch);

  return (
    <div className="chat-composer">
      <ComposerPrimitive.Root className="chat-composer__form">
        <ComposerPrimitive.Input
          className="chat-composer__input"
          aria-label="Message"
          placeholder="Ask about this lab…"
          rows={1}
          submitMode="enter"
        />
        {/* Off by default: a chat must not reach the network unless the learner asks for it. */}
        <button
          type="button"
          className={`chat-composer__web${webSearch ? " is-on" : ""}`}
          aria-pressed={webSearch}
          aria-label="Web search"
          title={webSearch ? "Web search on: the guide may search and read pages" : "Web search off"}
          onClick={() => setWebSearch(!webSearch)}
        >
          <Globe />
        </button>
        {running ? (
          <ComposerPrimitive.Cancel className="chat-composer__stop" aria-label="Stop">
            <Square />
          </ComposerPrimitive.Cancel>
        ) : (
          <ComposerPrimitive.Send className="chat-composer__send" aria-label="Send">
            <SendHorizontal />
          </ComposerPrimitive.Send>
        )}
      </ComposerPrimitive.Root>
      {picker && <div className="chat-composer__picker">{picker}</div>}
    </div>
  );
}
