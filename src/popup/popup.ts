import type { ExtensionMessage, MessageResponse } from "../shared/messages";
import type { FeedSource, JobKind, JobStatus } from "../shared/types";
import { IDLE_STATUS, isJobRunning } from "../shared/types";

const startBtn = document.getElementById("start") as HTMLButtonElement;
const stopBtn = document.getElementById("stop") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLParagraphElement;
const warningEl = document.getElementById("warning") as HTMLParagraphElement;
const foundEl = document.getElementById("found") as HTMLElement;
const succeededEl = document.getElementById("succeeded") as HTMLElement;
const successLabelEl = document.getElementById("success-label") as HTMLElement;
const failedEl = document.getElementById("failed") as HTMLElement;
const queuedEl = document.getElementById("queued") as HTMLElement;

function selectedSource(): FeedSource {
  const checked = document.querySelector(
    'input[name="source"]:checked',
  ) as HTMLInputElement | null;
  return checked?.value === "likes" ? "likes" : "bookmarks";
}

function selectedKind(): JobKind {
  const checked = document.querySelector(
    'input[name="kind"]:checked',
  ) as HTMLInputElement | null;
  return checked?.value === "delete" ? "delete" : "download";
}

function render(status: JobStatus): void {
  statusEl.textContent = status.message || status.phase;
  foundEl.textContent = String(status.found);
  failedEl.textContent = String(status.failed);
  queuedEl.textContent = String(status.queued);

  const kind = status.kind ?? selectedKind();
  if (kind === "delete") {
    successLabelEl.textContent = "Deleted";
    succeededEl.textContent = String(status.deleted);
    startBtn.classList.add("danger");
  } else {
    successLabelEl.textContent = "Downloaded";
    succeededEl.textContent = String(status.downloaded);
    startBtn.classList.remove("danger");
  }

  if (status.pathWarning) {
    warningEl.hidden = false;
    warningEl.textContent = status.pathWarning;
  } else {
    warningEl.hidden = true;
    warningEl.textContent = "";
  }

  const running = isJobRunning(status.phase);
  startBtn.disabled = running;
  stopBtn.disabled = !running;

  document
    .querySelectorAll<HTMLInputElement>('input[name="source"], input[name="kind"]')
    .forEach((input) => {
      input.disabled = running;
      if (input.name === "source" && status.source) {
        input.checked = input.value === status.source;
      }
      if (input.name === "kind" && status.kind) {
        input.checked = input.value === status.kind;
      }
    });
}

async function send(message: ExtensionMessage): Promise<MessageResponse> {
  return (await browser.runtime.sendMessage(message)) as MessageResponse;
}

async function refresh(): Promise<void> {
  const response = await send({ type: "GET_STATUS" });
  if (response.ok && response.status) {
    render(response.status);
  } else {
    render(IDLE_STATUS);
  }
}

document.querySelectorAll('input[name="kind"]').forEach((input) => {
  input.addEventListener("change", () => {
    if (selectedKind() === "delete") {
      successLabelEl.textContent = "Deleted";
      startBtn.classList.add("danger");
      startBtn.textContent = "Delete";
    } else {
      successLabelEl.textContent = "Downloaded";
      startBtn.classList.remove("danger");
      startBtn.textContent = "Start";
    }
  });
});

startBtn.addEventListener("click", async () => {
  const kind = selectedKind();
  if (kind === "delete") {
    const source = selectedSource();
    const ok = window.confirm(
      `Permanently remove all ${source} visible to this account on X?\n\nThis cannot be undone. Download media first if you still need it.`,
    );
    if (!ok) {
      return;
    }
  }

  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab?.id) {
    warningEl.hidden = false;
    warningEl.textContent = "No active tab found.";
    return;
  }

  const response = await send({
    type: "START_JOB",
    kind,
    source: selectedSource(),
    tabId: tab.id,
  });

  if (!response.ok) {
    warningEl.hidden = false;
    warningEl.textContent = response.error;
    return;
  }

  if (response.status) {
    render(response.status);
  }
  if (response.warning) {
    warningEl.hidden = false;
    warningEl.textContent = response.warning;
  }
});

stopBtn.addEventListener("click", async () => {
  const response = await send({ type: "STOP_JOB" });
  if (response.ok && response.status) {
    render(response.status);
  }
});

browser.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === "JOB_STATUS") {
    render(message.status);
  }
});

void refresh();
setInterval(() => {
  void refresh();
}, 1000);
