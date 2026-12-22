import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "../clipboard";
import { argsLine, chatGptToml, claudeDesktopEntry, claudeDesktopFile, DEFAULT_DOCKER_PATH } from "../../shared/mcpConfig";

const SECTIONS = [
  { id: "guide-start", title: "Getting started" },
  { id: "guide-board", title: "The board" },
  { id: "guide-ai", title: "Working with your AI assistant" },
  { id: "guide-claude", title: "Connect Claude Desktop" },
  { id: "guide-chatgpt", title: "Connect ChatGPT desktop" },
  { id: "guide-safety", title: "Keep your tools read-only" },
  { id: "guide-trouble", title: "Troubleshooting" },
] as const;

/** A code block with a Copy button; falls back to selecting the text when the clipboard is blocked. */
function Snippet({ label, text }: { label: string; text: string }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  // Long lines wrap; grow the box to fit them so nothing hides behind a scrollbar.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <div className="relative">
      <textarea
        ref={area}
        readOnly
        aria-label={label}
        value={text}
        spellCheck={false}
        rows={1}
        className="block w-full resize-none overflow-hidden whitespace-pre-wrap break-all rounded border border-stone-300 bg-stone-900 px-3 py-2 pr-20 font-mono text-xs leading-relaxed text-stone-100"
      />
      <button
        type="button"
        aria-label={`Copy ${label}`}
        className="absolute right-2 top-2 rounded bg-white px-2 py-0.5 text-xs text-stone-800 hover:bg-stone-100"
        onClick={() => void copyText(text, area.current).then(setCopied)}
      >
        {copied === true ? "Copied" : copied === false ? "Select + Ctrl+C" : "Copy"}
      </button>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-4 space-y-3">
      <h3 id={`${id}-h`} className="text-base font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

const Steps = ({ children }: { children: ReactNode }) => <ol className="list-decimal space-y-2 pl-5">{children}</ol>;
const Bullets = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1.5 pl-5">{children}</ul>;
const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
);
const Note = ({ children }: { children: ReactNode }) => (
  <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">{children}</p>
);

export function GuideView() {
  const [dockerPath, setDockerPath] = useState(DEFAULT_DOCKER_PATH);
  const path = dockerPath.trim() || DEFAULT_DOCKER_PATH;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-5xl gap-8 p-6">
        <nav aria-label="Guide contents" className="sticky top-0 hidden w-52 shrink-0 self-start pt-1 lg:block">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">Contents</p>
          <ul className="space-y-1 text-sm">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a className="text-stone-700 hover:underline" href={`#${s.id}`}>
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <article className="min-w-0 flex-1 space-y-8 text-sm leading-relaxed text-stone-800">
          <header>
            <h2 className="text-lg font-semibold">User guide</h2>
            <p className="mt-1 text-stone-600">
              Dwhite is your Eisenhower board. An AI assistant on your computer reads your tools (Slack, email, calendar,
              YouTrack, meeting notes) and <em>proposes</em> stickies; nothing changes until you accept a proposal.
            </p>
          </header>

          <Section id="guide-start" title="Getting started">
            <Steps>
              <li>
                Install and start <strong>Docker Desktop</strong>. In the Dwhite folder run <Code>docker compose up -d --build</Code>, then open{" "}
                <Code>http://127.0.0.1:5173</Code>.
              </li>
              <li>
                Fill in <strong>About me</strong>: your role, projects and goals, and the people whose requests matter. The
                assistant reads it before every scan to judge importance.
              </li>
              <li>Connect a desktop assistant: Claude Desktop or ChatGPT desktop (below). You can connect both.</li>
              <li>
                Connect your tools inside that assistant (Slack, Gmail, Google Calendar, YouTrack, tl;dv…). Dwhite only reads
                through the assistant and never writes to them.
              </li>
              <li>
                Click <strong>What's new</strong>, paste the copied request into the assistant, then review the proposals in
                the <strong>Inbox</strong>.
              </li>
            </Steps>
          </Section>

          <Section id="guide-board" title="The board">
            <p>
              Every sticky has an urgency and an importance from 1 to 5; 4 or more counts as high. That decides its quadrant:
            </p>
            <div className="grid max-w-lg grid-cols-2 gap-2 text-xs">
              <div className="rounded bg-rose-100 px-3 py-2"><strong>1 Do</strong> · urgent and important</div>
              <div className="rounded bg-sky-100 px-3 py-2"><strong>2 Schedule</strong> · important, not urgent</div>
              <div className="rounded bg-amber-100 px-3 py-2"><strong>3 Delegate</strong> · urgent, not important</div>
              <div className="rounded bg-stone-100 px-3 py-2"><strong>4 Eliminate / defer</strong> · neither</div>
            </div>
            <Bullets>
              <li>Double-click inside a quadrant to add a sticky; Enter saves, Esc cancels.</li>
              <li>Drag a sticky into another quadrant to rescore it. Double-click it to edit the summary.</li>
              <li>Click a sticky for details: scores, deadline, project, notes, source links and history.</li>
              <li>Hover and click ✓ (or “Mark done”) to complete it, and write the closing comment it asks for; it is kept in the history. Undo appears for a moment. Done stickies go to <strong>Archive</strong>.</li>
              <li><strong>Timeline</strong> shows how long each sticky was open, from created to done, by quadrant or by project.</li>
              <li>
                The <strong>Today</strong> strip shows today's focus, stickies due within 3 days or overdue, and ones untouched
                for 14+ days.
              </li>
            </Bullets>
          </Section>

          <Section id="guide-ai" title="Working with your AI assistant">
            <Bullets>
              <li>
                <strong>What's new</strong> copies a scan request that starts each source where the last scan ended. Pick other
                sources or one project before copying if you like.
              </li>
              <li>
                <strong>Inbox</strong> lists proposals. Hover one to see it on the board (a dashed ghost for a new or moved
                sticky, a blue outline for a changed one). Accept, Edit or Reject each one, or Accept all.
              </li>
              <li>You can also approve in the chat: “apply 1 and 3”. The assistant applies only what you name.</li>
              <li>
                Morning: <strong>Review today</strong> copies a request to plan the day. Evening: <strong>End of day</strong>{" "}
                copies one that writes a summary to <strong>Reviews</strong> and proposes tomorrow's focus.
              </li>
              <li>Ask anything: “What's in my Do quadrant?”, “Add this to Dwhite: …”.</li>
            </Bullets>
          </Section>

          <div className="space-y-2 rounded border border-stone-300 bg-white p-4">
            <label className="block">
              <span className="font-medium">Path to docker.exe on this computer</span>
              <span className="mb-1 block text-xs text-stone-500">
                Run <Code>where docker</Code> in a terminal to find it. The setups below use this path.
              </span>
              <input
                aria-label="Path to docker.exe"
                className="w-full rounded border border-stone-300 px-2 py-1.5 font-mono text-xs"
                value={dockerPath}
                onChange={(e) => setDockerPath(e.target.value)}
              />
            </label>
          </div>

          <Section id="guide-claude" title="Connect Claude Desktop">
            <Steps>
              <li>
                In Claude Desktop open <strong>Settings → Developer → Edit Config</strong>. This opens{" "}
                <Code>%APPDATA%\Claude\claude_desktop_config.json</Code>.
              </li>
              <li>
                Add this entry inside <Code>"mcpServers"</Code>, next to any servers already there (mind the commas):
                <div className="mt-2">
                  <Snippet label="Claude Desktop entry" text={claudeDesktopEntry(path)} />
                </div>
              </li>
              <li>
                If the file is empty or has no other servers, replace its contents with this instead:
                <div className="mt-2">
                  <Snippet label="Claude Desktop config file" text={claudeDesktopFile(path)} />
                </div>
              </li>
              <li>
                Fully quit Claude Desktop (system tray icon → <strong>Quit</strong>, not just closing the window) and start it
                again. Dwhite appears under connected servers, and its prompts (<em>Dwhite: what's new</em>,{" "}
                <em>Dwhite: add this</em>…) appear in the prompt menu.
              </li>
            </Steps>
            <p className="text-stone-600">
              Claude Desktop starts a short-lived container per chat with no network access, sharing Dwhite's data. Rebuilding
              Dwhite doesn't break it, but quit and restart Claude Desktop after an update so it loads the new tools.
            </p>
          </Section>

          <Section id="guide-chatgpt" title="Connect ChatGPT desktop">
            <Note>
              Local (STDIO) servers work only in the ChatGPT <strong>desktop app</strong>, not on chatgpt.com. OpenAI's MCP
              support is still changing; if the steps below don't match your app, check OpenAI's current MCP documentation.
            </Note>
            <p className="font-medium">Option A: in the app</p>
            <Steps>
              <li>
                Open <strong>Settings → MCP servers → Add server</strong>.
              </li>
              <li>
                Name: <Code>dwhite</Code>. Type: <strong>STDIO</strong>.
              </li>
              <li>
                Command:
                <div className="mt-2">
                  <Snippet label="ChatGPT command" text={path} />
                </div>
              </li>
              <li>
                Arguments (if the app asks for them one per line, split at the spaces):
                <div className="mt-2">
                  <Snippet label="ChatGPT arguments" text={argsLine()} />
                </div>
              </li>
              <li>Save, then restart the ChatGPT app.</li>
            </Steps>
            <p className="font-medium">Option B: in the config file</p>
            <p>
              The ChatGPT desktop app shares its MCP settings with Codex in <Code>%USERPROFILE%\.codex\config.toml</Code>. Add:
            </p>
            <Snippet label="ChatGPT config.toml" text={chatGptToml(path)} />
            <p className="font-medium">Using Dwhite in ChatGPT</p>
            <Bullets>
              <li>
                ChatGPT has no Dwhite prompt menu: use <strong>What's new</strong>, <strong>Review today</strong> and{" "}
                <strong>End of day</strong> here and paste the copied request into the chat.
              </li>
              <li>Start a free-form request with “Use Dwhite: call get_context first…” so it reads your About me and the scoring rules.</li>
              <li>
                If ChatGPT lists Dwhite's tools but doesn't use them in a normal chat, that is a known limitation of some app
                versions on Windows; try it from Codex in the same app.
              </li>
            </Bullets>
          </Section>

          <Section id="guide-safety" title="Keep your tools read-only">
            <p>
              Dwhite never writes to your tools and the assistant is told not to, but connectors such as Slack <em>can</em>{" "}
              post. Make that impossible during scans:
            </p>
            <Bullets>
              <li>
                <strong>Claude Desktop:</strong> Customize → Connectors → Slack → <strong>Custom</strong>. Keep the reading tools
                on Always allow; set every tool that writes (send message, draft, schedule, react, create/update canvas or list,
                upload) to <strong>Blocked</strong>.
              </li>
              <li>
                <strong>ChatGPT:</strong> turn off write actions for each connected app where its settings allow it, or keep
                approvals on so every write asks you first.
              </li>
            </Bullets>
          </Section>

          <Section id="guide-trouble" title="Troubleshooting">
            <Bullets>
              <li>
                <strong>The server shows as failed:</strong> check Docker Desktop is running, the <Code>dwhite:local</Code> image
                exists (<Code>docker compose up -d --build</Code> creates it), and the docker.exe path is right. Claude's log is{" "}
                <Code>%LOCALAPPDATA%\Claude\logs\mcp-server-dwhite.log</Code>.
              </li>
              <li>
                <strong>The assistant says Dwhite is read-only or doesn't know a tool:</strong> it still has the old tool list.
                Fully quit and restart the app.
              </li>
              <li>
                <strong>ChatGPT times out starting Dwhite:</strong> raise <Code>startup_timeout_sec</Code> in config.toml; the
                first <Code>docker run</Code> after a reboot can be slow.
              </li>
              <li>
                <strong>A source was skipped in a scan:</strong> its connector isn't connected in the assistant. Dwhite records it
                as failed and retries from the same point next time.
              </li>
            </Bullets>
          </Section>
        </article>
      </div>
    </div>
  );
}
