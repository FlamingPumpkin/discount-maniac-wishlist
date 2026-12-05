import { ready } from "@terminus-ai/sdk";
import app from "../schema";
import type { DashboardItem } from "./items";

type ItemFilter = DashboardItem["type"] | "all" | "deals" | "pending";
let live: Awaited<ReturnType<typeof app.items.live>> | undefined;
let editingId: string | undefined;
let busy = false;
const openDetails = new Set<string>();

declare global {
  interface Window {
    setFilter: (type: ItemFilter, button: HTMLElement) => void;
    renderItems: typeof renderItems;
    openAddModal: () => void;
    closeAddModal: () => void;
    saveNewItem: () => Promise<void>;
    exportData: () => void;
    importData: (event: Event) => void;
  }
}

let appData: DashboardItem[] = [];
let currentFilter: ItemFilter = "all";


function makeSvgPlaceholder(icon?: string): string {
  const safeIcon = escapeHtml(icon || "📦");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" fill="#141b2d"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="36">${safeIcon}</text></svg>`;
  return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}

function escapeHtml(value: string | undefined): string {
  return (value || "").replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[char];
  });
}

function safeHttpUrl(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function setSyncStatus(text: string): void {
  const badge = document.getElementById("syncStatus");
  if (badge) badge.innerText = text;
}

function reportError(operation: string, error: unknown): void {
  console.error(`${operation} failed`, error);
  const message = error instanceof Error ? error.message : String(error);
  setSyncStatus(operation + " failed");
  const feedback = document.getElementById("feedback");
  if (feedback) feedback.textContent = operation + ": " + message;
}

function normalizeImportedItem(value: unknown): DashboardItem | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.title !== "string" || !record.title.trim() || !record.id.trim() ||
    (record.type !== "todo" && record.type !== "tobuy" && record.type !== "wishlist")
  ) {
    return null;
  }

  const pricingRecord =
    record.pricing && typeof record.pricing === "object"
      ? (record.pricing as Record<string, unknown>)
      : undefined;
  const pricing = pricingRecord
    ? {
        official: typeof pricingRecord.official === "string" ? pricingRecord.official : undefined,
        current_best: typeof pricingRecord.current_best === "string" ? pricingRecord.current_best : undefined,
        target_deal: typeof pricingRecord.target_deal === "string" ? pricingRecord.target_deal : undefined,
        strategy: typeof pricingRecord.strategy === "string" ? pricingRecord.strategy : undefined
      }
    : undefined;
  const links = Array.isArray(record.links)
    ? record.links.flatMap((link: unknown) => {
        if (!link || typeof link !== "object") return [];
        const candidate = link as Record<string, unknown>;
        return typeof candidate.title === "string" && typeof candidate.url === "string"
          ? [{ title: candidate.title, url: candidate.url }]
          : [];
      })
    : undefined;

  return {
    id: record.id,
    title: record.title.trim().slice(0, 300),
    created_at: typeof record.created_at === "number" && Number.isFinite(record.created_at) ? record.created_at : undefined,
    type: record.type,
    icon: typeof record.icon === "string" ? record.icon : undefined,
    wiki_title: typeof record.wiki_title === "string" ? record.wiki_title : undefined,
    commons_query: typeof record.commons_query === "string" ? record.commons_query : undefined,
    img: typeof record.img === "string" ? record.img : undefined,
    price_summary: typeof record.price_summary === "string" ? record.price_summary : undefined,
    deal_alert: record.deal_alert === true || record.deal_alert === "true",
    deal_badge: typeof record.deal_badge === "string" ? record.deal_badge : undefined,
    pricing,
    notes: typeof record.notes === "string" ? record.notes : undefined,
    links,
    completed: record.completed === true || record.completed === "true"
  };
}

async function initStore() {
  try {
    const info = await ready();
    live = await app.items.live({ limit: 500 });
    const records = live;
    const syncRecords = () => {
      appData = records.records.map((record) => ({ id: record.id, ...record.value }));
      const pending = records.records.some((record) => record.pending);
      setSyncStatus(pending ? "Changes pending…" : `Terminus · @${info.user?.handle ?? "connected"}`);
      renderItems();
    };
    records.subscribe(syncRecords);
    syncRecords();
    document.querySelectorAll<HTMLButtonElement>(".store-action").forEach((el) => { el.disabled = false; });
  } catch (error) {
    reportError("Connecting to Terminus", error);
  }
}

async function persistItem(item: DashboardItem) {
  if (!live) throw new Error("Terminus is not connected.");
  const { id, ...fields } = item;
  // Optional backup fields may be undefined; only send JSON values.
  const value = JSON.parse(JSON.stringify(fields)) as typeof fields;
  await live.put(id, value);
}

function updateCounters() {
  const setTxt = (id: string, val: number) => {
    const el = document.getElementById(id);
    if (el) el.innerText = String(val);
  };
  setTxt("cnt-all", appData.length);
  setTxt("cnt-deals", appData.filter((i) => i.deal_alert).length);
  setTxt("cnt-todo", appData.filter((i) => i.type === "todo").length);
  setTxt("cnt-tobuy", appData.filter((i) => i.type === "tobuy").length);
  setTxt("cnt-wishlist", appData.filter((i) => i.type === "wishlist").length);
}

export function renderItems() {
  const list = document.getElementById("taskList");
  const searchBox = document.getElementById("searchBox") as HTMLInputElement | null;
  if (!list) return;

  const q = (searchBox?.value || "").toLowerCase();
  list.innerHTML = "";

  const filtered = appData.filter((item) => {
    const matchType =
      currentFilter === "all" ||
      (currentFilter === "deals" && item.deal_alert) ||
      (currentFilter === "pending" && !item.completed) ||
      item.type === currentFilter;
    const matchSearch =
      item.title.toLowerCase().includes(q) ||
      (item.notes && item.notes.toLowerCase().includes(q)) ||
      (item.price_summary && item.price_summary.toLowerCase().includes(q));
    return matchType && matchSearch;
  });

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = !live ? "Waiting for Terminus…" : (appData.length ? "No matching items." : "Nothing here yet. Add your first item.");
    list.appendChild(empty);
  }
  filtered.sort((a, b) => Number(a.completed) - Number(b.completed) || (b.created_at ?? 0) - (a.created_at ?? 0));
  filtered.forEach((item) => {
    const row = document.createElement("div");
    row.className = `task-row ${item.completed ? "completed" : ""} ${item.deal_alert && !item.completed ? "deal-active" : ""}`;

    let badgeClass = "badge-todo";
    let badgeName = "To-Do";
    if (item.type === "tobuy") {
      badgeClass = "badge-tobuy";
      badgeName = "To-Buy";
    } else if (item.type === "wishlist") {
      badgeClass = "badge-wishlist";
      badgeName = "Wishlist";
    }

    const dealFlameHtml =
      item.deal_alert && item.deal_badge
        ? `<span class="deal-flame-badge">${escapeHtml(item.deal_badge)}</span>`
        : "";
    const priceHtml = item.price_summary ? `<span class="price-pill">${escapeHtml(item.price_summary)}</span>` : "";

    let pricingBoxHtml = "";
    if (item.pricing) {
      pricingBoxHtml = `
        <div class="deal-breakdown-box">
          ${item.pricing.official ? `<div class="price-metric"><span class="metric-title">Regular price:</span><span class="metric-val">${escapeHtml(item.pricing.official)}</span></div>` : ""}
          ${item.pricing.current_best ? `<div class="price-metric"><span class="metric-title">Best current price:</span><span class="metric-val best">${escapeHtml(item.pricing.current_best)}</span></div>` : ""}
          ${item.pricing.target_deal ? `<div class="price-metric"><span class="metric-title">Target price:</span><span class="metric-val target">🎯 ${escapeHtml(item.pricing.target_deal)}</span></div>` : ""}
          ${item.pricing.strategy ? `<div class="strategy-note"><strong>💡 Strategy:</strong> ${escapeHtml(item.pricing.strategy)}</div>` : ""}
        </div>
      `;
    }

    let linksHtml = "";
    if (item.links?.length) {
      linksHtml =
        '<div class="links-strip">' +
        item.links
          .map((link) => {
            const url = safeHttpUrl(link.url);
            return url
              ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="action-link">🔗 ${escapeHtml(link.title || "Link")}</a>`
              : "";
          })
          .join("") +
        "</div>";
    }

    const safeFallback = makeSvgPlaceholder(item.icon);
    const currentSrc = safeHttpUrl(item.img) || safeFallback;
    const escapedId = escapeHtml(item.id);

    row.innerHTML = `
      <div class="row-header">
        <input type="checkbox" class="custom-check" ${item.completed ? "checked" : ""} aria-label="Mark ${escapeHtml(item.title)} complete" data-action="toggle" data-id="${escapedId}">
        <div class="thumb-wrapper" >
          <img id="img-${escapedId}" src="${escapeHtml(currentSrc)}" class="item-img" alt="Item thumbnail" loading="lazy">
        </div>
        <div class="title-col">
          <span class="task-name">${escapeHtml(item.title)}</span>
          <div class="badge-strip">
            <span class="badge ${badgeClass}">${badgeName}</span>
            ${dealFlameHtml}
          </div>
        </div>
      </div>
      <div class="row-footer">
        ${priceHtml}
        <div class="actions-group">
          <button class="expand-btn" id="btn-exp-${escapedId}" data-action="details" data-id="${escapedId}" aria-expanded="${openDetails.has(item.id)}">${openDetails.has(item.id) ? "▲ Less" : "▼ Details"}</button>
          <button class="expand-btn" data-action="edit" data-id="${escapedId}">Edit</button>
          <button class="del-btn" data-action="delete" data-id="${escapedId}" title="Delete">✕</button>
        </div>
      </div>
      <div class="row-details ${openDetails.has(item.id) ? "open" : ""}" id="details-${escapedId}">
        ${pricingBoxHtml}
        ${item.notes ? `<div class="item-notes-text">${escapeHtml(item.notes)}</div>` : ""}
        ${linksHtml}
      </div>
    `;
    list.appendChild(row);
    const image = row.querySelector("img");
    image?.addEventListener("error", () => {
      image.src = safeFallback;
    }, { once: true });
  });

  updateCounters();
}

document.addEventListener("click", async (e) => {
  const target = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-action]") : null;
  if (!target) return;

  const action = target.dataset.action;
  const id = target.dataset.id;
  if (!id) return;

  if (action === "details") {
    const el = document.getElementById("details-" + id);
    if (el) {
      el.classList.toggle("open");
      const open = el.classList.contains("open");
      if (open) openDetails.add(id); else openDetails.delete(id);
      target.innerText = open ? "▲ Less" : "▼ Details";
      target.setAttribute("aria-expanded", String(open));
    }
  } else if (action === "delete") {
    if (live && confirm("Delete this item?")) {
      try {
        await live.delete(id);
        openDetails.delete(id);
      } catch (error) {
        reportError("Deleting item", error);
      }
    }
  } else if (action === "edit") {
    const item = appData.find((candidate) => candidate.id === id);
    if (item) openEditor(item);
  }
});

document.addEventListener("change", async (e) => {
  const target = e.target instanceof HTMLInputElement ? e.target : null;
  if (!target) return;
  if (target.dataset.action === "toggle" && target.dataset.id) {
    const it = appData.find((i) => i.id === target.dataset.id);
    if (it) {
      try {
        target.disabled = true;
        await persistItem({ ...it, completed: target.checked });
      } catch (error) {
        target.checked = it.completed;
        reportError("Updating item status", error);
      } finally {
        target.disabled = false;
      }
    }
  }
});

window.setFilter = (type: ItemFilter, btn: HTMLElement) => {
  currentFilter = type;
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  renderItems();
};

window.renderItems = renderItems;
const field = (name: string) => document.getElementById("modal" + name) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const dialog = document.getElementById("addModal") as HTMLDialogElement;
const form = document.getElementById("itemForm") as HTMLFormElement;
const save = document.getElementById("saveItem") as HTMLButtonElement;
const formError = document.getElementById("formError") as HTMLParagraphElement;

function openEditor(item?: DashboardItem) {
  if (!live || dialog.open) return;
  editingId = item?.id;
  field("Title").value = item?.title ?? "";
  field("Type").value = item?.type ?? (currentFilter === "todo" || currentFilter === "tobuy" ? currentFilter : "wishlist");
  field("Price").value = item?.price_summary ?? "";
  field("Img").value = item?.img ?? "";
  field("Notes").value = item?.notes ?? "";
  field("Link").value = item?.links?.[0]?.url ?? "";
  (field("Deal") as HTMLInputElement).checked = item?.deal_alert ?? false;
  document.getElementById("editorTitle")!.textContent = item ? "Edit item" : "New item";
  formError.textContent = "";
  dialog.showModal();
  field("Title").focus();
}

window.openAddModal = () => openEditor();
window.closeAddModal = () => { if (!busy) dialog.close(); };
dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
form.addEventListener("submit", (event) => { event.preventDefault(); void window.saveNewItem(); });

window.saveNewItem = async () => {
  if (busy || !live || !form.reportValidity()) return;
  const title = field("Title").value.trim();
  if (!title) { formError.textContent = "Enter a name."; return; }
  const editing = appData.find((item) => item.id === editingId);
  if (editingId && !editing) { formError.textContent = "This item was removed."; return; }
  const rawImg = field("Img").value.trim();
  const rawLink = field("Link").value.trim();
  const img = safeHttpUrl(rawImg);
  const url = safeHttpUrl(rawLink);
  if ((rawImg && !img) || (rawLink && !url)) {
    formError.textContent = "Use an http:// or https:// address.";
    return;
  }
  const previous = editing?.links ?? [];
  const deal = (field("Deal") as HTMLInputElement).checked;
  const item: DashboardItem = {
    ...editing,
    id: editing?.id ?? crypto.randomUUID(),
    title,
    type: field("Type").value as DashboardItem["type"],
    created_at: editing?.created_at ?? Date.now(),
    completed: editing?.completed ?? false,
    icon: editing?.icon ?? "🎯",
    img,
    price_summary: field("Price").value.trim(),
    notes: field("Notes").value.trim(),
    deal_alert: deal,
    deal_badge: deal ? editing?.deal_badge || "Deal" : "",
    links: [...(url ? [{ title: previous[0]?.title ?? "Product link", url }] : []), ...previous.slice(1)],
  };
  busy = true;
  save.disabled = true;
  formError.textContent = "";
  try {
    await persistItem(item);
    dialog.close();
  } catch (error) {
    formError.textContent = error instanceof Error ? error.message : "Could not save this item.";
    reportError("Saving item", error);
  } finally {
    busy = false;
    save.disabled = false;
  }
};

window.exportData = () => {
  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(appData, null, 2));
  const dlAnchor = document.createElement("a");
  dlAnchor.setAttribute("href", dataStr);
  dlAnchor.setAttribute("download", `discount_maniac_wishlist_backup.json`);
  dlAnchor.click();
};

window.importData = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = "";
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const imported: unknown = JSON.parse(String(e.target?.result));
      if (!Array.isArray(imported)) throw new Error("The backup must contain an array of items.");
      const normalized = imported.map(normalizeImportedItem);
      const validItems = normalized.filter((item): item is DashboardItem => item !== null);
      if (validItems.length !== normalized.length) {
        throw new Error("The backup contains an item with an invalid ID, title or category.");
      }
      if (!live) throw new Error("Terminus is not connected.");
      const existing = new Set(appData.map((item) => item.id));
      for (const item of validItems) {
        if (existing.has(item.id)) continue;
        await persistItem(item);
        existing.add(item.id);
      }
      document.getElementById("feedback")!.textContent = "Import finished. Existing items were kept.";
    } catch (error) {
      console.error("Import failed.", error);
      reportError("Importing backup", error);
    }
  };
  reader.readAsText(file);
};

function updateCountdowns() {
  const now = new Date();
  const next = (date: (year: number) => Date) => {
    const candidate = date(now.getFullYear());
    const end = new Date(candidate);
    end.setDate(end.getDate() + 1);
    return now < end ? candidate : date(now.getFullYear() + 1);
  };
  const blackFriday = (year: number, daysAfter = 0) => {
    const nov1 = new Date(year, 10, 1);
    const thanksgiving = 22 + ((4 - nov1.getDay() + 7) % 7);
    return new Date(year, 10, thanksgiving + 1 + daysAfter);
  };
  const targetAli = next((year) => new Date(year, 10, 11));
  const targetBF = next(blackFriday);
  const targetCM = next((year) => blackFriday(year, 3));

  function formatDiff(target: Date) {
    const diff = target.getTime() - now.getTime();
    if (diff <= 0) return "Started!";
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
    const mins = Math.floor((diff / (1000 * 60)) % 60);
    return `${days}d ${hours.toString().padStart(2, "0")}h ${mins.toString().padStart(2, "0")}m`;
  }

  const elAli = document.getElementById("timer-ali");
  const elBF = document.getElementById("timer-bf");
  const elCM = document.getElementById("timer-cm");

  if (elAli) elAli.innerText = formatDiff(targetAli);
  if (elBF) elBF.innerText = formatDiff(targetBF);
  if (elCM) elCM.innerText = formatDiff(targetCM);
  for (const [el, date] of [[elAli, targetAli], [elBF, targetBF], [elCM, targetCM]] as const) {
    const label = el?.parentElement?.querySelector(".cd-date");
    if (label) label.textContent = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(date);
  }
}

setInterval(updateCountdowns, 60000);
updateCountdowns();
renderItems();
void initStore();