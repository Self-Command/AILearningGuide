import { SendHorizontal, Square } from "lucide-react";
import { ComposerPrimitive } from "@assistant-ui/react";
import { useThreadIsRunning } from "@assistant-ui/core/react";
import "./threads.css";

export interface ComposerProps {
  /** Right-aligned slot for the model picker (Task 13 wires it from the panel). */
  picker?: React.ReactNode;
}

/** The message composer: Enter sends, Shift+Enter inserts a newline, Stop replaces Send while running. */
export function Composer({ picker }: ComposerProps = {}) {
  const running = useThreadIsRunning();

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
