// Tiketi - accueil
const CATS = ["Tous", "Concerts", "Mariages", "Conférences", "Sport", "Soirées"];
const MEDIA_BUCKET = "tiketi-media";
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/heic", "image/heif"]);
const EV = [];
let FEAT = [];
let eventsLoadState = "loading";
let cat = "Tous", hi = 0;
let searchCategory = "Tous", searchText = "", selectedTicket = "standard", hasAuthenticatedSession = false;
let checkoutState = {
  eventId: null,
  categoryId: null,
  quantity: 1,
  method: "mpesa",
  phone: "",
  order: null,
  payment: null,
  tickets: null,
  subscription: null,
  countdown: null,
  polling: null
};
try {
  const savedCheckout = sessionStorage.getItem("tiketi-checkout");
  if (savedCheckout) {
    const restored = JSON.parse(savedCheckout);
    if (restored && restored.order && typeof restored.order.id === "string") {
      checkoutState = { ...checkoutState, ...restored, subscription: null, countdown: null, polling: null };
    }
  }
} catch (error) {
  console.warn("La session de commande n’a pas pu être restaurée.", error);
}
function persistCheckoutState() {
  const payment = checkoutState.payment;
  const safePayment = payment ? {
    reference: payment.reference,
    method: payment.method,
    status: payment.status,
    expires_at: payment.expires_at,
    phone_mask: payment.phone_mask || maskPhone(payment.phone || checkoutState.phone)
  } : null;
  sessionStorage.setItem("tiketi-checkout", JSON.stringify({
    eventId: checkoutState.eventId,
    categoryId: checkoutState.categoryId,
    quantity: checkoutState.quantity,
    method: checkoutState.method,
    order: checkoutState.order,
    payment: safePayment
  }));
}
let createStep = 1, selectedEventType = "Concert";
const EVENT_TYPES = ["Concert", "Mariage", "Conférence", "Match", "Soirée", "Autre"];
const EVENT_TYPE_ICONS = {
  Concert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h6V3h-8z"/></svg>',
  Mariage: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M8 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM16 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/><path d="m12 2 2 2-2 2-2-2 2-2z"/></svg>',
  Conférence: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM7 12h10v4h3v6H4v-6h3v-4z"/></svg>',
  Match: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5 3 2-1 4h-4L9 9l3-2z"/></svg>',
  Soirée: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.4 7.2L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.8L12 2zM19 2l1 2 2 1-2 1-1 2-1-2-2-1 2-1 1-2z"/></svg>',
  Autre: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 2h4v8h8v4h-8v8h-4v-8H2v-4h8V2z"/></svg>'
};
const eventDraft = {
  title: "", date: "", time: "", venue: "", description: "",
  coverImageFile: null, coverImagePreviewUrl: "", coverImagePath: null, coverImageChanged: false,
  invitationImageFile: null, invitationImagePreviewUrl: "", invitationImagePath: null, invitationImageChanged: false,
  ticketCurrency: "USD",
  ticketCategories: [{ name: "Standard", price: "15" }, { name: "VIP", price: "45" }]
};
const createdEvents = [];
let nextCreatedEventId = 1, activeCreatedEventId = null;
let isEditingEvent = false;
let currentAuthUser = null, currentProfileData = null;
let profileLoadedForUser = null, profileLoadingForUser = null;
function releaseDraftImagePreview(kind) {
  const previewKey = `${kind}ImagePreviewUrl`;
  const previewUrl = eventDraft[previewKey];
  const imageIsSavedLocally = createdEvents.some((event) => event.image === previewUrl);
  if (typeof previewUrl === "string" && previewUrl.startsWith("blob:") && !imageIsSavedLocally) URL.revokeObjectURL(previewUrl);
  eventDraft[previewKey] = "";
}
function setDraftImage(kind, file) {
  releaseDraftImagePreview(kind);
  eventDraft[`${kind}ImageFile`] = file || null;
  eventDraft[`${kind}ImagePreviewUrl`] = file ? URL.createObjectURL(file) : "";
  if (kind === "cover") {
    eventDraft.coverImagePath = null;
    eventDraft.coverImageChanged = true;
  }
  if (kind === "invitation") {
    eventDraft.invitationImagePath = null;
    eventDraft.invitationImageChanged = true;
  }
}
function resetEventDraft() {
  releaseDraftImagePreview("cover");
  releaseDraftImagePreview("invitation");
  Object.assign(eventDraft, {
    title: "", date: "", time: "", venue: "", description: "",
    coverImageFile: null, coverImagePreviewUrl: "", coverImagePath: null, coverImageChanged: false,
    invitationImageFile: null, invitationImagePreviewUrl: "", invitationImagePath: null, invitationImageChanged: false,
    ticketCurrency: "USD",
    ticketCategories: [{ name: "Standard", price: "15" }, { name: "VIP", price: "45" }]
  });
  createStep = 1;
  selectedEventType = "Concert";
  activeCreatedEventId = null;
  isEditingEvent = false;
  selectedInvitationTemplate = null;
  invitationTemplateDraft = null;
  invitePaletteChanged = false;
  invitationTemplateCategory = "all";
  invitationUndoStack = [];
  invitationRedoStack = [];
  guestListLoadSequence += 1;
  guests = [];
  guestListLoadState = "idle";
  guestListLoadError = "";
  guestListEventId = null;
  invitationPdfFiles.clear();
  invitationPdfProgress = { current: 0, total: 0, error: "" };
  guestSendPendingConfirmation.clear();
}
function formatTicketPrice(value) {
  const amount = Number(value);
  return `${Number.isFinite(amount) ? amount.toLocaleString("fr-FR") : "0"} ${eventDraft.ticketCurrency === "CDF" ? "FC" : "$"}`;
}
let inviteNames = "Jean & Marie", inviteMessage = "Nous serions heureux de célébrer ce moment avec vous.", invitePalette = "gold";
let invitePaletteChanged = false;
let selectedInvitationTemplate = null;
let invitationTemplateCategory = "all";
let invitationTemplates = [];
let invitationTemplatesOwnerId = null;
let invitationTemplatesAdmin = false;
let invitationTemplatesLoadState = "idle";
let invitationTemplatesLoadError = "";
let invitationTemplatesLoadSequence = 0;
let invitationTemplateDraft = null;
let invitationUndoStack = [];
let invitationRedoStack = [];
let guestFormOpen = false;
let guests = [];
let guestListLoadState = "idle";
let guestListLoadError = "";
let guestListLoadSequence = 0;
let guestListEventId = null;
let invitationPdfFiles = new Map();
let invitationPdfGenerationInProgress = false;
let invitationPdfProgress = { current: 0, total: 0, error: "" };
let guestSendPendingConfirmation = new Set();
const INVITE_PALETTES = {
  gold: ["#b7793e", "#ead2a3"],
  rose: ["#be456d", "#ffd0dc"],
  blue: ["#0251B0", "#C7D1DD"],
  green: ["#328365", "#c5eadb"]
};
let notificationFilter = "Toutes";
const NOTIFICATION_FILTERS = ["Toutes", "Billets", "Événements", "Compte"];
const notifications = [];
const tickets = [];
const appSettings = { push: true, email: true, reminders: true, language: "fr", currency: "USD" };
const $ = (s) => document.querySelector(s);

function renderWelcome() {
  const welcome = $("#welcome-screen");
  if (new URLSearchParams(location.search).has("screen")) return;
  if (!EV.length) {
    welcome.hidden = true;
    document.body.classList.remove("welcome-open");
    return;
  }
  const event = EV[Math.floor(Math.random() * EV.length)];
  $("#welcome-backdrop").style.background = event.g;
  $("#welcome-image").src = event.image;
  $("#welcome-event-category").textContent = event.c;
  $("#welcome-event-title").textContent = event.t;
  welcome.hidden = false;
  document.body.classList.add("welcome-open");
  $("#welcome-explore").addEventListener("click", () => {
    welcome.hidden = true;
    document.body.classList.remove("welcome-open");
  });
}

function cats() {
  $("#cats").innerHTML = CATS.map((c) => `<button class="cat ${c === cat ? "on" : ""}" data-c="${c}">${c}</button>`).join("");
  $("#cats").querySelectorAll(".cat").forEach((b) => (b.onclick = () => { cat = b.dataset.c; cats(); rails(); }));
}

function hero(i) {
  const e = FEAT[i];
  const heroElement = $("#hero");
  const background = $("#hero-bg");
  const content = document.querySelector(".hero-in");
  if (!e) {
    heroElement.classList.add("hero-empty");
    background.hidden = true;
    content.hidden = true;
    return;
  }
  heroElement.classList.remove("hero-empty");
  background.hidden = false;
  content.hidden = false;
  background.classList.add("out");
  setTimeout(() => {
    background.style.background = e.image
      ? `linear-gradient(180deg,rgba(8,6,20,.08),rgba(8,6,20,.58)),url("${e.image.replace(/"/g, "%22")}") center/cover`
      : e.g;
    $("#h-badge").textContent = i === 0 ? "À la une" : e.c;
    $("#h-titre").textContent = e.t;
    $("#h-meta").textContent = e.d + " — " + e.l;
    $("#h-buy").href = $("#h-det").href = "evenement.html?id=" + e.id;
    $("#dots").innerHTML = FEAT.map((_, k) => `<span class="${k === i ? "on" : ""}"></span>`).join("");
    background.classList.remove("out");
  }, i === hi && background.style.background ? 250 : 0);
  hi = i;
}

const poster = (e) => `<a class="poster" href="evenement.html?id=${e.id}" style="background:${e.g}">${e.image ? `<img class="poster-image" src="${escapeHTML(e.image)}" alt="" loading="lazy" decoding="async">` : ""}<div class="t"><div class="k">${escapeHTML(e.c)}</div><div class="n">${escapeHTML(e.t)}</div><div class="d">${escapeHTML(e.d.split(" à ")[0])}</div></div></a>`;

function rails() {
  const l = cat === "Tous" ? EV : EV.filter((e) => e.c === cat);
  if (!l.length) {
    const message = eventsLoadState === "loading"
      ? "Chargement des événements..."
      : eventsLoadState === "error"
        ? "Impossible de charger les événements. Vérifiez votre connexion."
        : "Aucun événement pour le moment";
    $("#rails").innerHTML = `<div class="empty">${message}</div>`;
    return;
  }
  const head = (t) => `<h2>${t}<a href="explorer.html">Voir tout<svg class="ic"><use href="#i-next"/></svg></a></h2>`;
  $("#rails").innerHTML =
    `<section class="rail">${head("Top 10 à Kinshasa")}<div class="track">${l.slice(0, 10).map((e, i) => `<div class="item"><span class="rank">${i + 1}</span>${poster(e)}</div>`).join("")}</div></section>` +
    `<section class="rail">${head("Populaires en ce moment")}<div class="track">${l.map(poster).join("")}</div></section>` +
    `<section class="rail">${head("Cette semaine")}<div class="track">${l.map((e) => `<a class="land" href="evenement.html?id=${e.id}"><div class="im" style="background:${e.g}">${e.image ? `<img class="land-image" src="${escapeHTML(e.image)}" alt="" loading="lazy" decoding="async">` : ""}<span class="event-price-ticket event-price-ticket-overlay">${escapeHTML(serverMoney(e.p, e.ticketCurrency || "USD"))}</span></div><div class="tx"><h3>${escapeHTML(e.t)}</h3><p>${escapeHTML(e.d)}</p><p>${escapeHTML(e.l)}</p></div></a>`).join("")}</div></section>`;
}

const screenView = $("#screen-view");
const ratings = [4.8, 4.6, 4.7, 4.9, 4.8, 4.5, 4.6];
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

function renderSearchResults() {
  const resultsContainer = $("#search-results");
  if (eventsLoadState === "loading") {
    resultsContainer.innerHTML = '<div class="screen-empty">Chargement des événements...</div>';
    return;
  }
  if (eventsLoadState === "error") {
    resultsContainer.innerHTML = '<div class="screen-empty">Impossible de charger les événements. Vérifiez votre connexion.</div>';
    return;
  }
  const query = searchText.trim().toLocaleLowerCase("fr");
  const results = EV.filter((e) => {
    const matchesText = !query || `${e.t} ${e.c} ${e.l}`.toLocaleLowerCase("fr").includes(query);
    return matchesText && (searchCategory === "Tous" || e.c === searchCategory);
  });
  resultsContainer.innerHTML = results.length
    ? results.map((e) => `<a class="search-result" href="evenement.html?id=${e.id}">
        <div class="result-art" style="--event-gradient:${e.g}">${e.image ? `<img src="${escapeHTML(e.image)}" alt="" loading="lazy" decoding="async">` : ""}</div>
        <div class="result-copy"><strong>${escapeHTML(e.t)}</strong><small>${escapeHTML(e.d)}<br>${escapeHTML(e.l)}</small>
          <div class="result-rating">${Number.isFinite(Number(e.id)) ? `<b>★</b> ${ratings[Number(e.id) - 1] || "—"} <span>(${Math.round(120 + Number(e.id) * 83)} avis)</span>` : "Événement publié"}</div>
        </div><span class="result-price event-price-ticket">${escapeHTML(serverMoney(e.p, e.ticketCurrency || "USD"))}</span>
      </a>`).join("")
    : '<div class="screen-empty">Aucun événement trouvé. Essayez un autre mot-clé.</div>';
}

function renderSearch() {
  searchText = "";
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "explorer.html"));
  screenView.innerHTML = `<div class="screen-toolbar">
      <button class="screen-back" type="button" data-go-home aria-label="Retour à l’accueil">‹</button>
      <label class="screen-search"><svg class="ic"><use href="#i-search"/></svg>
        <input id="search-query" type="search" name="tiketi-event-search" value="" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Concert, artiste, lieu..." aria-label="Rechercher un événement">
      </label>
      <button class="screen-cancel" type="button" data-go-home>Annuler</button>
    </div>
    <h1 class="screen-title">Résultats de recherche</h1>
    <div class="screen-categories">${CATS.map((c) => `<button class="screen-chip ${c === searchCategory ? "selected" : ""}" type="button" data-search-category="${escapeHTML(c)}">${escapeHTML(c)}</button>`).join("")}</div>
    <div class="screen-results" id="search-results"></div>`;
  renderSearchResults();
}

function renderEvent(id) {
  const e = EV.find((event) => String(event.id) === String(id));
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "explorer.html"));
  if (!e) {
    const message = eventsLoadState === "loading"
      ? "Chargement de l’événement..."
      : eventsLoadState === "error"
        ? "Impossible de charger l’événement. Vérifiez votre connexion puis réessayez."
        : "Événement introuvable.";
    screenView.innerHTML = `<div class="event-not-found"><p>${message}</p><button class="screen-cancel" type="button" ${eventsLoadState === "error" ? "data-retry-events" : "data-go-search"}>${eventsLoadState === "error" ? "Réessayer" : "Voir les événements"}</button></div>`;
    return;
  }
  const categories = e.ticketCategories && e.ticketCategories.length
    ? e.ticketCategories.map((item) => ({ key: item.id, id: item.id, name: item.name, price: item.price }))
    : [
        { key: "standard", id: null, name: "Standard", price: e.p },
        { key: "vip", id: null, name: "VIP", price: null }
      ];
  selectedTicket = categories[0].key;
  screenView.innerHTML = `<div class="event-cover" style="--event-gradient:${e.g}">
      ${e.image ? `<img class="event-cover-image" src="${escapeHTML(e.image)}" alt="Affiche de ${escapeHTML(e.t)}" fetchpriority="high" decoding="async">` : ""}
      <div class="cover-actions">
        <button class="cover-control" type="button" data-go-search aria-label="Retour">‹</button>
        <button class="cover-control" type="button" data-share aria-label="Partager l’événement"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.5 6.6-4"/><path d="m8.7 13.5 6.6 4"/></svg></button>
      </div>
      <span class="cover-label">${escapeHTML(e.c)}</span>
    </div>
    <article class="event-content">
      <div class="event-heading"><h1>${escapeHTML(e.t)} <span class="verified" aria-label="Organisateur vérifié">✓</span></h1>
        <button class="cover-control favorite" type="button" data-favorite aria-label="Ajouter aux favoris" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
      </div>
      <div class="event-rating"><b>★</b> ${ratings[Number(e.id) - 1] || "—"} <span>${Number.isFinite(Number(e.id)) ? `(${(120 + Number(e.id) * 83).toLocaleString("fr-FR")} avis)` : ""}</span></div>
      <div class="event-facts">
        <div class="event-fact"><span class="fact-icon">▦</span><span>${escapeHTML(e.d)}</span></div>
        <div class="event-fact"><span class="fact-icon">●</span><span>${escapeHTML(e.l)}, Kinshasa</span></div>
        <div class="event-fact"><span class="fact-icon">◇</span><span>Prix selon catégorie · ${escapeHTML(e.ticketCurrency || "USD")}</span></div>
      </div>
      <section class="event-section"><h2>À propos</h2><p>Un rendez-vous ${escapeHTML(e.c.toLowerCase())} à ne pas manquer à Kinshasa. Retrouvez ${escapeHTML(e.t)} dans une ambiance exceptionnelle.</p></section>
      <section class="event-section" id="ticket-section"><h2>Catégories de billets</h2>
        <div class="ticket-options">${categories.map((category, index) => `<button class="ticket-option ${index === 0 ? "selected" : ""}" type="button" data-ticket="${escapeHTML(category.key)}" data-category-id="${category.id ? escapeHTML(category.id) : ""}" aria-pressed="${index === 0}"><span>${escapeHTML(category.name)}</span><span class="event-price-ticket event-price-ticket-inline">${category.price === null || category.price === undefined ? "[PRIX]" : escapeHTML(serverMoney(category.price, e.ticketCurrency || "USD"))}</span></button>`).join("")}</div>
      </section>
    </article>
    <button class="event-buy" type="button" data-buy-ticket>Continuer vers ma commande</button>`;
}

async function loadPublishedEvents() {
  const config = window.TIKETI_CONFIG;
  if (!config || !config.supabaseUrl || !config.supabaseAnonKey) {
    eventsLoadState = "error";
    rails();
    const params = new URLSearchParams(location.search);
    if (params.get("screen") === "search") renderSearchResults();
    if (params.get("screen") === "event") renderEvent(params.get("id"));
    return;
  }
  try {
    const client = checkoutClient();
    let response = await client.from("events")
      .select("id,title,event_type,event_date,event_time,venue,ticket_currency,cover_image_path,event_ticket_categories(id,name,price)")
      .eq("status", "published")
      .order("event_date", { ascending: true });
    if (response.error && ["42703", "PGRST204"].includes(response.error.code)) {
      console.warn("Les colonnes d’images Tiketi ne sont pas encore installées. Exécutez la migration 20261206000000_media_profiles.sql.");
      response = await client.from("events")
        .select("id,title,event_type,event_date,event_time,venue,ticket_currency,event_ticket_categories(id,name,price)")
        .eq("status", "published")
        .order("event_date", { ascending: true });
    }
    const { data, error } = response;
    if (error) throw new Error(error.message || "Impossible de charger les événements.");
    if (!Array.isArray(data)) throw new Error("Réponse invalide lors du chargement des événements.");

    const gradients = [
      "linear-gradient(160deg,#0251B0,#D1FF42 60%,#06284d)",
      "linear-gradient(160deg,#0ea5e9,#0251B0 60%,#071b36)",
      "linear-gradient(160deg,#f97316,#be185d 60%,#3b0a2a)"
    ];
    const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
      weekday: "short", day: "numeric", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", timeZone: "Africa/Kinshasa"
    });
    const events = data.map((row, index) => {
      const start = new Date(`${row.event_date}T${row.event_time}`);
      const formattedDate = Number.isNaN(start.getTime())
        ? "[DATE]"
        : dateFormatter.format(start);
      const ticketCategories = Array.isArray(row.event_ticket_categories) ? row.event_ticket_categories : [];
      return {
        id: row.id,
        t: row.title,
        c: row.event_type,
        d: formattedDate,
        l: row.venue,
        p: ticketCategories.length ? ticketCategories[0].price : null,
        ticketCurrency: row.ticket_currency,
        ticketCategories,
        g: gradients[index % gradients.length],
        image: mediaPublicUrl(row.cover_image_path),
        coverImagePath: row.cover_image_path || null
      };
    });
    EV.splice(0, EV.length, ...events);
    eventsLoadState = "loaded";
    FEAT = EV.slice(0, 3);
    CATS.splice(1, CATS.length - 1, ...Array.from(new Set(events.map((event) => event.c))));
    cat = "Tous";
    searchCategory = "Tous";
    cats();
    hero(0);
    rails();
    if (new URLSearchParams(location.search).get("screen") === "event") {
      renderEvent(new URLSearchParams(location.search).get("id"));
    } else if (new URLSearchParams(location.search).get("screen") === "search") {
      renderSearchResults();
    }
  } catch (error) {
    eventsLoadState = "error";
    rails();
    const params = new URLSearchParams(location.search);
    if (params.get("screen") === "search") renderSearchResults();
    if (params.get("screen") === "event") renderEvent(params.get("id"));
    console.error("Chargement des événements Supabase impossible.", error);
    toast(error.message || "Impossible de charger les événements.");
  }
}

function serverMoney(amount, currency) {
  if (amount === undefined || amount === null) return "[PLACEHOLDER]";
  return `${String(amount)} ${currency || "[PLACEHOLDER]"}`;
}

function renderOrder() {
  const event = EV.find((item) => String(item.id) === String(checkoutState.eventId));
  const configMissing = !window.TIKETI_CONFIG || !window.TIKETI_CONFIG.supabaseUrl || !window.TIKETI_CONFIG.supabaseAnonKey || !window.supabase;
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  if (checkoutState.order) {
    const order = checkoutState.order;
    screenView.innerHTML = `<section class="checkout-page">
      <div class="checkout-toolbar"><button class="create-back" type="button" data-checkout-back aria-label="Retour à l’événement">‹</button><h1>Ma commande</h1></div>
      <article class="checkout-event"><div class="checkout-event-art" style="background:${event ? event.g : "var(--surface-2)"}"></div><div><strong>${escapeHTML(order.event_title || (event && event.t) || "[ÉVÉNEMENT]")}</strong><span>${escapeHTML(order.event_date || (event && event.d) || "[DATE]")} · ${escapeHTML(order.venue || (event && event.l) || "[LIEU]")}</span></div></article>
      <div class="checkout-prices">
        <p><span>${escapeHTML(order.category_name || "Billets")} · ${escapeHTML(String(order.quantity || 1))} × ${serverMoney(order.unit_price, order.currency)}</span><strong>${serverMoney(order.subtotal, order.currency)}</strong></p>
        <p><span>Frais de service</span><strong>${serverMoney(order.service_fee, order.currency)}</strong></p>
        <p class="checkout-total"><span>Total à payer</span><strong>${serverMoney(order.total, order.currency)}</strong></p>
      </div>
      <p class="checkout-hint">Stock réservé jusqu’à l’expiration de la commande.</p>
      <p class="checkout-countdown" id="checkout-countdown" aria-live="polite"></p>
      <button class="checkout-primary" type="button" data-continue-payment>Choisir un mode de paiement</button>
    </section>`;
    startCheckoutCountdown(order.expires_at);
    return;
  }
  screenView.innerHTML = `<section class="checkout-page">
    <div class="checkout-toolbar"><button class="create-back" type="button" data-checkout-back aria-label="Retour à l’événement">‹</button><h1>Ma commande</h1></div>
    ${event ? `<article class="checkout-event"><div class="checkout-event-art" style="background:${event.g}"></div><div><strong>${escapeHTML(event.t)}</strong><span>${escapeHTML(event.d)} · ${escapeHTML(event.l)}</span></div></article>` : ""}
    ${configMissing ? '<p class="checkout-notice" role="status">Le paiement est en configuration. Supabase : [URL du projet] et [clé publique anon].</p>' : ""}
    ${!checkoutState.categoryId ? '<p class="checkout-notice" role="status">Cet événement d’aperçu n’a pas encore de catégorie publiée avec stock réservable.</p>' : ""}
    <form class="checkout-form" id="checkout-order-form">
      <label class="checkout-label">Quantité de billets
        <span class="checkout-quantity"><button type="button" data-quantity="-1" aria-label="Retirer un billet">−</button><output id="checkout-quantity">${checkoutState.quantity}</output><button type="button" data-quantity="1" aria-label="Ajouter un billet">+</button></span>
      </label>
      <p class="checkout-hint">Le stock sera réservé pendant 10 minutes après validation. Les montants détaillés seront calculés par le serveur.</p>
      <label class="checkout-label" for="checkout-email">E-mail pour recevoir les billets</label>
      <input class="checkout-input" id="checkout-email" name="email" type="email" autocomplete="email" placeholder="nom@exemple.com" required>
      <label class="checkout-label" for="checkout-phone">Téléphone</label>
      <input class="checkout-input" id="checkout-phone" name="phone" type="tel" autocomplete="tel" placeholder="+243 [NUMÉRO]" required>
      <div class="checkout-prices" id="checkout-prices" hidden></div>
      <p class="checkout-error" id="checkout-error" role="alert" hidden></p>
      <button class="checkout-primary" type="submit">Valider la commande</button>
    </form>
  </section>`;
}

function renderPayment() {
  const order = checkoutState.order;
  if (!order) { navigateTo("order", checkoutState.eventId); return; }
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  const methods = [
    ["mpesa", "M-Pesa", "M"],
    ["airtel", "Airtel Money", "A"],
    ["orange", "Orange Money", "O"],
    ["afrimoney", "Afrimoney", "Af"],
    ["card", "Visa / Mastercard", "V"]
  ];
  screenView.innerHTML = `<section class="checkout-page">
    <div class="checkout-toolbar"><button class="create-back" type="button" data-payment-back aria-label="Retour à la commande">‹</button><h1>Mode de paiement</h1></div>
    <div class="checkout-prices">
      <h2>Récapitulatif</h2>
      <p><span>${escapeHTML(order.category_name || "Billets")} · ${escapeHTML(String(order.quantity || 1))} × ${serverMoney(order.unit_price, order.currency)}</span><strong>${serverMoney(order.subtotal, order.currency)}</strong></p>
      <p><span>Frais de service</span><strong>${serverMoney(order.service_fee, order.currency)}</strong></p>
      <p class="checkout-total"><span>Total à payer</span><strong>${serverMoney(order.total, order.currency)}</strong></p>
    </div>
    <div class="checkout-methods" role="group" aria-label="Choisir le mode de paiement">
      ${methods.map(([id, title, mark]) => `<button type="button" class="checkout-method ${checkoutState.method === id ? "selected" : ""}" data-payment-method="${id}" aria-pressed="${checkoutState.method === id}"><span class="checkout-method-mark" aria-hidden="true">${mark}</span><span>${title}</span><span class="checkout-radio" aria-hidden="true"></span></button>`).join("")}
    </div>
    <label class="checkout-label" for="payment-phone">Numéro Mobile Money</label>
    <input class="checkout-input" id="payment-phone" type="tel" autocomplete="tel" placeholder="+243 [NUMÉRO]" value="${escapeHTML(checkoutState.phone)}" ${checkoutState.method === "card" ? "disabled" : ""}>
    <p class="checkout-error" id="checkout-error" role="alert" hidden></p>
    <button class="checkout-primary" type="button" data-start-payment>Payer maintenant</button>
    <p class="checkout-hint">Les informations de paiement sont traitées par le prestataire sécurisé. Tiketi ne collecte pas les données de carte.</p>
  </section>`;
}

function maskPhone(phone) {
  const value = String(phone || "");
  return value.length > 4 ? `${value.slice(0, 4)}••••${value.slice(-2)}` : "[NUMÉRO MASQUÉ]";
}

function renderPaymentPending() {
  const order = checkoutState.order;
  const payment = checkoutState.payment || {};
  const phone = payment.phone || payment.phone_mask || checkoutState.phone;
  const displayedPhone = payment.phone_mask || maskPhone(phone);
  const isCard = payment.method === "card";
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  screenView.innerHTML = `<section class="checkout-page checkout-pending">
    <div class="checkout-pulse" aria-hidden="true"></div>
    <h1>${isCard ? "Finalise ton paiement" : "Confirme sur ton téléphone"}</h1>
    <p>${isCard ? "La confirmation de ton paiement par carte est en cours." : `Une demande de paiement a été envoyée au <strong>${escapeHTML(displayedPhone)}</strong>.`}</p>
    <p class="checkout-countdown" id="checkout-countdown" aria-live="polite"></p>
    <ol class="checkout-steps">
      <li class="active">Demande envoyée</li><li>Validation du code PIN</li><li>Création des billets</li>
    </ol>
    <p class="checkout-hint">${isCard ? "La confirmation est suivie automatiquement." : "Valide la demande sur ton téléphone. Ne communique jamais ton code PIN."}</p>
    ${payment.message ? `<p class="checkout-hint">${escapeHTML(payment.message)}</p>` : ""}
    <p class="checkout-error" id="checkout-error" role="alert" hidden></p>
    ${isCard ? "" : '<button class="checkout-primary" type="button" data-resend-payment>Renvoyer la demande</button><button class="checkout-secondary" type="button" data-change-phone>Changer de numéro</button>'}
    <p class="checkout-reference">Référence : ${escapeHTML(payment.reference || "[EN ATTENTE]")}</p>
  </section>`;
  startOrderRealtime();
  startCheckoutCountdown(order && order.expires_at);
}

function renderPaymentResult(paid, result = {}) {
  clearInterval(checkoutState.polling);
  clearInterval(checkoutState.countdown);
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  const order = checkoutState.order || {};
  const payment = checkoutState.payment || {};
  const title = paid ? "Paiement confirmé" : "Paiement non abouti";
  screenView.innerHTML = `<section class="checkout-page checkout-result ${paid ? "paid" : "failed"}">
    <div class="checkout-result-mark" aria-hidden="true">${paid ? "✓" : "×"}</div>
    <h1>${title}</h1>
    ${paid
      ? `<p>Référence : <strong>${escapeHTML(result.reference || payment.reference || "[RÉFÉRENCE]")}</strong></p>
         <p>Mode : ${escapeHTML(payment.method || checkoutState.method)}</p>
         <p>Montant : <strong>${serverMoney(order.total, order.currency)}</strong></p>
         <button class="checkout-primary" type="button" data-view-paid-tickets>Voir mes billets</button>
         <a class="checkout-secondary checkout-link" href="https://wa.me/[NUMÉRO]" target="_blank" rel="noopener">Contacter sur WhatsApp</a>
         <button class="checkout-secondary" type="button" data-payment-receipt>Télécharger le reçu</button>`
      : `<p>Aucun montant n'a été débité.</p>
         <p>${escapeHTML(result.message || "Le paiement n’a pas pu aboutir.")}</p>
         <button class="checkout-primary" type="button" data-retry-payment>Réessayer</button>
         <button class="checkout-secondary" type="button" data-payment-back>Choisir un autre mode</button>`}
  </section>`;
}

function checkoutError(message) {
  const error = $("#checkout-error");
  if (!error) { toast(message); return; }
  error.textContent = message;
  error.hidden = false;
}

async function functionErrorMessage(error, fallback) {
  if (error && error.context && typeof error.context.json === "function") {
    try {
      const body = await error.context.json();
      if (body && typeof body.error === "string") return body.error;
    } catch (parseError) {
      console.warn("La réponse d’erreur du service est illisible.", parseError);
    }
  }
  return error && error.message ? error.message : fallback;
}

async function submitCheckoutOrder(form) {
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const client = checkoutClient();
    const result = await client.functions.invoke("create-ticket-order", {
      body: {
        event_id: checkoutState.eventId,
        category_id: checkoutState.categoryId,
        quantity: checkoutState.quantity,
        email: form.elements.namedItem("email").value.trim(),
        phone: form.elements.namedItem("phone").value.trim()
      }
    });
    if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible de créer la commande."));
    checkoutState.order = result.data.order;
    checkoutState.phone = form.elements.namedItem("phone").value.trim();
    persistCheckoutState();
    renderOrder();
  } catch (error) {
    checkoutError(error.message);
  } finally {
    button.disabled = false;
  }
}

async function beginCheckoutPayment(reuseCurrentReference = false) {
  const button = $("[data-start-payment]");
  const errorTarget = $("#checkout-error");
  checkoutState.phone = $("#payment-phone") ? $("#payment-phone").value.trim() : checkoutState.phone;
  button.disabled = true;
  if (errorTarget) errorTarget.hidden = true;
  try {
    const client = checkoutClient();
    const previousPayment = checkoutState.payment;
    const changedPaymentDetails = previousPayment && previousPayment.status === "pending" &&
      (previousPayment.method !== checkoutState.method ||
        (checkoutState.phone && (previousPayment.phone
          ? previousPayment.phone !== checkoutState.phone
          : previousPayment.phone_mask && previousPayment.phone_mask !== maskPhone(checkoutState.phone))));
    const shouldReuseReference = reuseCurrentReference ||
      Boolean(previousPayment && previousPayment.status === "pending" && !changedPaymentDetails);
    if (changedPaymentDetails) {
      const cancellation = await client.functions.invoke("cancel-ticket-payment", {
        body: { order_id: checkoutState.order.id, reference: previousPayment.reference }
      });
      if (cancellation.error) throw new Error(await functionErrorMessage(cancellation.error, "Impossible d’annuler la demande en cours."));
      if (cancellation.data.status === "paid") {
        receivePaymentStatus(cancellation.data);
        return;
      }
      if (cancellation.data.status !== "cancelled") throw new Error("La demande précédente est toujours active. Attends sa confirmation avant de changer de numéro.");
      checkoutState.payment = { ...previousPayment, status: "cancelled" };
      persistCheckoutState();
    }
    const result = await client.functions.invoke("create-payment", {
      body: {
        order_id: checkoutState.order.id,
        method: checkoutState.method,
        phone: checkoutState.method === "card" ? null : checkoutState.phone,
        reference: shouldReuseReference && previousPayment ? previousPayment.reference : undefined
      }
    });
    if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible de démarrer le paiement."));
    checkoutState.payment = { ...result.data, method: checkoutState.method, phone: checkoutState.phone };
    persistCheckoutState();
    if (checkoutState.method === "card" && result.data.checkout_url) {
      const checkoutUrl = new URL(result.data.checkout_url);
      if (checkoutUrl.protocol !== "https:") throw new Error("L’adresse de paiement sécurisée est invalide.");
      location.assign(checkoutUrl.href);
      return;
    }
    if (checkoutState.method === "card") throw new Error("Le prestataire n’a pas fourni sa page de paiement sécurisée. Vérifie le statut avant toute nouvelle tentative.");
    navigateTo("payment-confirmation", checkoutState.order.id);
  } catch (error) {
    checkoutError(error.message);
  } finally {
    button.disabled = false;
  }
}

async function resendCheckoutPayment() {
  await beginCheckoutPayment(true);
  if (checkoutState.payment) renderPaymentPending();
}

function startOrderRealtime() {
  if (!checkoutState.order || !checkoutState.payment || !checkoutState.payment.reference || !window.TIKETI_CONFIG || !window.supabase) return;
  try {
    const client = checkoutClient();
    if (checkoutState.subscription) client.removeChannel(checkoutState.subscription);
    clearInterval(checkoutState.polling);
    checkoutState.subscription = client.channel(`order:${checkoutState.order.id}`, {
      config: { broadcast: { self: false } }
    }).on("broadcast", { event: "payment-status" }, ({ payload }) => receivePaymentStatus(payload)).subscribe();
    refreshCheckoutPaymentStatus();
    checkoutState.polling = setInterval(refreshCheckoutPaymentStatus, 5000);
  } catch (error) {
    checkoutError(error.message);
  }
}

function receivePaymentStatus(payload) {
  if (!payload || !["paid", "failed", "expired"].includes(payload.status)) return;
  checkoutState.payment = { ...checkoutState.payment, status: payload.status, reference: payload.reference || checkoutState.payment.reference };
  persistCheckoutState();
  const url = new URL(location.href);
  url.searchParams.set("screen", "payment-result");
  history.replaceState({}, "", url);
  renderPaymentResult(payload.status === "paid", payload);
}

async function refreshCheckoutPaymentStatus() {
  try {
    const client = checkoutClient();
    const result = await client.functions.invoke("get-ticket-payment-status", {
      body: { order_id: checkoutState.order.id, reference: checkoutState.payment.reference }
    });
    if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible de vérifier le paiement."));
    if (result.data && ["paid", "failed", "expired"].includes(result.data.status)) receivePaymentStatus(result.data);
  } catch (error) {
    checkoutError(error.message);
  }
}

function startCheckoutCountdown(expiresAt) {
  clearInterval(checkoutState.countdown);
  const update = () => {
    const target = Date.parse(expiresAt || "");
    const remaining = Math.max(0, Number.isFinite(target) ? target - Date.now() : 0);
    const element = $("#checkout-countdown");
    if (element) {
      const minutes = Math.floor(remaining / 60000);
      const seconds = Math.floor((remaining % 60000) / 1000);
      element.textContent = `Temps restant : ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }
    if (!remaining) clearInterval(checkoutState.countdown);
  };
  update();
  checkoutState.countdown = setInterval(update, 1000);
}

function renderAuth(mode) {
  const isSignup = mode === "signup";
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="signup-screen">
      <div class="signup-logo"><img class="signup-logo-image" src="assets/logo-tiketi-white.png" alt="Tiketi"></div>
      <h1>${isSignup ? "Créez votre compte" : "Connectez-vous"}</h1>
      <form class="signup-form" id="${isSignup ? "signup-form" : "login-form"}">
        ${isSignup ? '<label class="signup-field"><input name="name" type="text" placeholder="Nom complet" autocomplete="name" required></label>' : ""}
        <label class="signup-field"><input name="contact" type="text" placeholder="Email ou téléphone" autocomplete="${isSignup ? "email" : "username"}" required></label>
        <label class="signup-field"><input id="auth-password" name="password" type="password" placeholder="${isSignup ? "Mot de passe (8 caractères min.)" : "Mot de passe"}" autocomplete="${isSignup ? "new-password" : "current-password"}" ${isSignup ? "minlength=\"8\"" : ""} required><button class="signup-toggle" type="button" data-toggle-password aria-label="Afficher le mot de passe" aria-pressed="false"><svg class="eye-closed" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a15.8 15.8 0 0 1-3.1 3.9"/><path d="M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 4-.8"/></svg><svg class="eye-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button></label>
        <button class="signup-submit" type="submit">${isSignup ? "S’inscrire" : "Se connecter"}</button>
      </form>
      ${isSignup ? "" : '<p class="signup-login"><button type="button" data-password-reset>Mot de passe oublié ?</button></p>'}
      <div class="signup-divider">ou</div>
      <button class="signup-social" type="button" data-social="Google"><svg class="signup-social-icon" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.72 7.18l7.64 5.92c4.46-4.13 7.12-10.21 7.12-17.57Z"/><path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.75-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.88.93 7.55 2.56 10.78l7.97-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.88l-7.64-5.92c-2.13 1.43-4.86 2.28-8.26 2.28-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/></svg>Continuer avec Google</button>
      <button class="signup-social" type="button" data-social="Facebook"><svg class="signup-social-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1877F2" d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073c0 6.022 4.388 11.027 10.125 11.927v-8.432H7.078v-3.495h3.047V9.41c0-3.017 1.792-4.684 4.533-4.684 1.312 0 2.686.235 2.686.235v2.953h-1.513c-1.49 0-1.956.93-1.956 1.883v2.26h3.328l-.532 3.495h-2.796V24C19.612 23.1 24 18.095 24 12.073Z"/></svg>Continuer avec Facebook</button>
      <p class="signup-login">${isSignup ? 'Déjà un compte ? <button type="button" data-login>Se connecter</button>' : 'Pas encore de compte ? <button type="button" data-signup>Créer un compte</button>'}</p>
    </section>`;
}

function renderSignup() { renderAuth("signup"); }
function renderLogin() { renderAuth("login"); }

function renderEmailConfirmation() {
  const contact = sessionStorage.getItem("tiketi-pending-confirmation-contact");
  if (!contact) {
    navigateTo("login");
    return;
  }
  const kind = sessionStorage.getItem("tiketi-pending-confirmation-kind");
  const isPhone = kind === "phone";
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="signup-screen confirmation-screen">
      <div class="signup-logo"><img class="signup-logo-image" src="assets/logo-tiketi-white.png" alt="Tiketi"></div>
      <h1>${isPhone ? "Confirme ton numéro" : "Confirme ton adresse e-mail"}</h1>
      <p class="signup-subtitle">${isPhone ? "Saisis le code à 6 chiffres envoyé par SMS à" : "Saisis le code à 6 chiffres reçu par e-mail, ou ouvre le lien de confirmation envoyé à"}</p>
      <p class="confirmation-address">${escapeHTML(contact)}</p>
      <form class="signup-form" data-signup-confirmation-form>
        <label class="signup-field"><input name="token" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" placeholder="000000" aria-label="Code de confirmation à 6 chiffres" required></label>
        <button class="signup-submit" type="submit">Confirmer</button>
      </form>
      ${isPhone ? "" : '<p class="confirmation-link-note">Tu peux aussi ouvrir le lien dans l’e-mail. Pense à vérifier les courriers indésirables.</p>'}
      <button class="confirmation-resend" type="button" data-resend-confirmation>${isPhone ? "Renvoyer le code par SMS" : "Renvoyer le code ou le lien par e-mail"}</button>
      <p class="signup-login"><button type="button" data-confirmation-back>Retour à la connexion</button></p>
    </section>`;
}

function renderPasswordReset() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="signup-screen">
      <div class="signup-logo"><img class="signup-logo-image" src="assets/logo-tiketi-white.png" alt="Tiketi"></div>
      <h1>Réinitialiser le mot de passe</h1>
      <p class="signup-subtitle">Nous t’enverrons un lien pour choisir un nouveau mot de passe.</p>
      <form class="signup-form" id="password-reset-form">
        <label class="signup-field"><input name="email" type="email" placeholder="Adresse e-mail" autocomplete="email" required></label>
        <button class="signup-submit" type="submit">Envoyer le lien</button>
      </form>
      <p class="signup-login"><button type="button" data-login>Retour à la connexion</button></p>
    </section>`;
}

function renderPasswordUpdate() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="signup-screen">
      <div class="signup-logo"><img class="signup-logo-image" src="assets/logo-tiketi-white.png" alt="Tiketi"></div>
      <h1>Choisir un nouveau mot de passe</h1>
      <form class="signup-form" id="password-update-form">
        <label class="signup-field"><input name="password" type="password" placeholder="Nouveau mot de passe (8 caractères min.)" autocomplete="new-password" minlength="8" required></label>
        <label class="signup-field"><input name="passwordConfirm" type="password" placeholder="Confirmer le mot de passe" autocomplete="new-password" minlength="8" required></label>
        <button class="signup-submit" type="submit">Enregistrer le mot de passe</button>
      </form>
      <p class="signup-login"><button type="button" data-login>Retour à la connexion</button></p>
    </section>`;
}

function renderAuthCallback() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="signup-screen confirmation-screen">
      <div class="signup-logo"><img class="signup-logo-image" src="assets/logo-tiketi-white.png" alt="Tiketi"></div>
      <h1>Vérification en cours</h1>
      <p class="signup-subtitle">Nous vérifions ton lien. Cette page va se mettre à jour automatiquement.</p>
    </section>`;
}

function renderProfileContent(user, profile) {
  const metadata = user && user.user_metadata ? user.user_metadata : {};
  const metadataName = metadata.full_name || metadata.name || "";
  const storedName = profile && typeof profile.display_name === "string" ? profile.display_name.trim() : "";
  const name = metadataName || (storedName && storedName !== "Utilisateur" ? storedName : "")
    || (user && (user.email || user.phone)) || "Mon compte";
  const contact = user ? user.email || user.phone || "" : "";
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
  const avatarUrl = profile && profile.avatar_image_path
    ? mediaPublicUrl(profile.avatar_image_path)
    : metadata.avatar_url || metadata.picture || "";
  screenView.innerHTML = `<section class="profile-cover">
      <button class="profile-avatar" type="button" data-pick-profile-avatar aria-label="Modifier la photo de profil">
        ${avatarUrl ? `<img src="${escapeHTML(avatarUrl)}" alt="">` : `<span>${escapeHTML(initials)}</span>`}
        <span class="profile-avatar-edit">Modifier la photo</span>
      </button>
      ${user ? '<input class="media-file-hidden" id="profile-avatar-file" type="file" data-profile-avatar-file accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif">' : ""}
      ${user ? '<small class="profile-avatar-hint">Les photos volumineuses sont optimisées automatiquement.</small>' : ""}
      <h1>${escapeHTML(name)}</h1>
      ${contact ? `<p>${escapeHTML(contact)}</p>` : ""}
    </section>
    <div class="profile-content">
      <section class="profile-menu" aria-label="Espace utilisateur">
        <button class="profile-menu-row" type="button" data-profile-action="Mes tickets"><img class="profile-menu-icon" src="assets/icons/ticket_1160025.png" alt="" aria-hidden="true"><span class="profile-menu-label">Mes tickets</span></button>
        <button class="profile-menu-row" type="button" data-profile-action="Mes événements"><img class="profile-menu-icon" src="assets/icons/calendar_17382867.png" alt="" aria-hidden="true"><span class="profile-menu-label">Mes événements</span></button>
        <button class="profile-menu-row" type="button" data-profile-action="Scan"><img class="profile-menu-icon" src="assets/icons/scanner_13426106.png" alt="" aria-hidden="true"><span class="profile-menu-label">Scan</span></button>
        <button class="profile-menu-row" type="button" data-profile-action="Assistance"><img class="profile-menu-icon" src="assets/icons/headset_807323.png" alt="" aria-hidden="true"><span class="profile-menu-label">Assistance</span></button>
        <button class="profile-menu-row" type="button" data-profile-action="À propos"><img class="profile-menu-icon" src="assets/icons/note_8899094.png" alt="" aria-hidden="true"><span class="profile-menu-label">À propos</span></button>
        <button class="profile-menu-row" type="button" data-profile-action="Paramètres"><img class="profile-menu-icon" src="assets/icons/settings_17943766.png" alt="" aria-hidden="true"><span class="profile-menu-label">Paramètres</span></button>
        ${hasAuthenticatedSession ? '<button class="profile-menu-row" type="button" data-profile-action="Déconnexion"><img class="profile-menu-icon" src="assets/icons/import_3518497.png" alt="" aria-hidden="true"><span class="profile-menu-label">Déconnexion</span></button>' : ""}
      </section>
    </div>`;
  loadAdminPayoutsEntry();
}

async function renderProfile() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  const user = currentAuthUser;
  const metadataName = user && user.user_metadata
    ? String(user.user_metadata.full_name || user.user_metadata.name || "").trim()
    : "";
  renderProfileContent(user, currentProfileData);
  if (!user || profileLoadedForUser === user.id || profileLoadingForUser === user.id) return;

  profileLoadingForUser = user.id;
  try {
    let result = await checkoutClient().from("profiles")
      .select("user_id,display_name,avatar_image_path")
      .eq("user_id", user.id)
      .maybeSingle();
    if (result.error && ["42703", "PGRST204"].includes(result.error.code)) {
      result = await checkoutClient().from("profiles")
        .select("user_id,display_name")
        .eq("user_id", user.id)
        .maybeSingle();
    }
    if (result.error) throw result.error;
    if (!currentAuthUser || currentAuthUser.id !== user.id) return;
    currentProfileData = result.data || {};
    if ((!currentProfileData.display_name || currentProfileData.display_name === "Utilisateur") && metadataName) {
      await saveProfileName(user, metadataName);
    }
    profileLoadedForUser = user.id;
    renderProfileContent(user, currentProfileData);
  } catch (error) {
    console.error("Chargement du profil Tiketi impossible.", error);
    toast(error.message || "Impossible de charger votre profil.");
  } finally {
    if (profileLoadingForUser === user.id) profileLoadingForUser = null;
  }
}

async function saveProfileAvatar(file) {
  const user = currentAuthUser;
  if (!user) throw new Error("Connectez-vous pour modifier votre photo de profil.");
  const profileImage = await prepareProfileAvatar(file);
  const oldPath = currentProfileData && currentProfileData.avatar_image_path;
  const path = await uploadMediaFile(profileImage, user.id, ["profile", "avatar"]);
  const result = await checkoutClient().from("profiles").upsert({
    user_id: user.id,
    display_name: String(user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name) || currentProfileData && currentProfileData.display_name || ""),
    avatar_image_path: path
  }, { onConflict: "user_id" });
  if (result.error) throw result.error;
  currentProfileData = { ...(currentProfileData || {}), avatar_image_path: path };
  profileLoadedForUser = user.id;
  if (oldPath && oldPath !== path) {
    const cleanup = await checkoutClient().storage.from(MEDIA_BUCKET).remove([oldPath]);
    if (cleanup.error) console.warn("L’ancienne photo de profil n’a pas pu être supprimée.", cleanup.error);
  }
}

async function loadAdminPayoutsEntry() {
  const config = window.TIKETI_CONFIG;
  if (!config || !config.supabaseUrl || !config.supabaseAnonKey || !window.supabase) return;
  try {
    const result = await checkoutClient().auth.getSession();
    if (result.error) throw result.error;
    const session = result.data.session;
    if (!session || !session.user.app_metadata || session.user.app_metadata.role !== "admin") return;
    if (new URLSearchParams(location.search).get("screen") !== "profile") return;
    const menu = screenView.querySelector(".profile-menu");
    if (!menu || menu.querySelector("[data-open-admin-payouts]")) return;
    menu.insertAdjacentHTML("afterbegin", `<button class="profile-menu-row" type="button" data-open-admin-payouts><img class="profile-menu-icon" src="assets/icons/settings_17943766.png" alt="" aria-hidden="true"><span class="profile-menu-label">Administration des versements</span></button>`);
  } catch (error) {
    console.error("Chargement de l’accès administrateur impossible.", error);
  }
}

function renderAbout() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="about-page">
      <div class="about-toolbar"><button class="create-back" type="button" data-about-back aria-label="Retour">‹</button><h1>À propos</h1></div>
      <h2 class="about-document-title">INFORMATIONS LÉGALES DE TIKETI</h2>
      <p class="about-updated">Dernière mise à jour : 1er décembre 2026</p>
      <section class="about-card">
        <h3>1. Mentions légales</h3>
        <p>Tiketi est une plateforme numérique de gestion d'événements, de billetterie en ligne et de contrôle d'accès.</p>
        <ul>
          <li><strong>Éditeur :</strong> Tiketi, représentée par Giovanny Dinkuta César</li>
          <li><strong>Adresse :</strong> [À COMPLÉTER], Kinshasa, République démocratique du Congo</li>
          <li><strong>Numéro d'enregistrement (RCCM / Id. Nat.) :</strong> [À COMPLÉTER]</li>
          <li><strong>E-mail :</strong> [À COMPLÉTER]</li>
          <li><strong>Téléphone / WhatsApp :</strong> [À COMPLÉTER]</li>
        </ul>
      </section>
      <section class="about-card">
        <h3>2. Conditions générales d'utilisation (CGU)</h3>
        <p><strong>2.1 Objet.</strong> Tiketi permet aux visiteurs de consulter des événements et d'acheter des billets en ligne, et aux organisateurs de créer des événements, vendre des billets, envoyer des invitations et contrôler l'accès.</p>
        <p><strong>2.2 Accès.</strong> Consulter les événements ne demande pas de compte. Acheter un billet ou créer un événement demande un compte. L'utilisateur s'engage à fournir des informations exactes et à protéger ses identifiants. Il est responsable de toute activité faite depuis son compte.</p>
        <p><strong>2.3 Rôle de Tiketi.</strong> Tiketi est un intermédiaire technique. L'événement, son contenu, son programme et son déroulement sont sous la seule responsabilité de l'organisateur.</p>
        <p><strong>2.4 Obligations des organisateurs.</strong> L'organisateur garantit que les informations publiées sont exactes (date, lieu, prix, programme), qu'il a le droit d'organiser l'événement, et qu'il respecte les lois en vigueur et les autorisations nécessaires. Il est responsable de son équipe d'accueil et des accès accordés grâce au code de l'événement. Il doit confirmer lui-même chaque membre de l'équipe qui rejoint son événement.</p>
        <p><strong>2.5 Comportements interdits.</strong> Il est interdit de publier des événements frauduleux, faux ou illégaux, de falsifier ou copier des billets, de revendre des billets de manière abusive, de perturber le service, de tenter d'accéder à des données qui ne vous appartiennent pas, ou d'utiliser Tiketi à des fins illicites. Tiketi peut suspendre ou supprimer, sans préavis, tout compte ou événement qui ne respecte pas ces règles.</p>
        <p><strong>2.6 Propriété intellectuelle.</strong> La marque, le logo, le design et le code de Tiketi sont protégés et ne peuvent être copiés sans autorisation écrite. Les contenus publiés par les organisateurs (affiches, textes, photos) restent leur propriété, mais ils accordent à Tiketi le droit de les afficher pour promouvoir l'événement.</p>
        <p><strong>2.7 Disponibilité.</strong> Tiketi fait de son mieux pour assurer un service continu, mais ne garantit pas l'absence d'interruptions (maintenance, panne, problème de réseau ou d'opérateur).</p>
        <p><strong>2.8 Responsabilité.</strong> Tiketi n'est pas responsable de l'annulation, du report, de la qualité ou de la sécurité d'un événement, ni des dommages liés à la participation à un événement. Dans la mesure permise par la loi, la responsabilité de Tiketi est limitée au montant payé pour la transaction concernée.</p>
      </section>
      <section class="about-card">
        <h3>3. Conditions générales de vente (CGV)</h3>
        <p><strong>3.1 Prix.</strong> Les prix sont indiqués en dollars américains (USD) ou en francs congolais (CDF), selon l'événement, et sont fixés par l'organisateur. Des frais de service Tiketi de 5 % du prix du billet s'ajoutent et sont affichés avant le paiement. Aucun frais caché n'est ajouté après.</p>
        <p><strong>3.2 Paiement.</strong> Le paiement se fait par mobile money, Visa ou Mastercard. La commande est confirmée uniquement après réception du paiement. En cas de paiement débité sans billet reçu, contactez le support avec votre preuve de paiement.</p>
        <p><strong>3.3 Billet.</strong> Après paiement, l'acheteur reçoit un billet avec un code QR unique, dans son espace Tiketi et par SMS ou e-mail. Le billet est personnel : ne publiez pas votre code QR, car toute personne qui le présente en premier peut entrer.</p>
        <p><strong>3.4 Contrôle d'accès.</strong> Chaque billet n'est valable qu'une seule fois. Une fois scanné et validé, il ne peut plus être utilisé et le message « Le ticket a déjà été validé » s'affiche. Le scan nécessite une connexion internet. En cas de copie ou de duplication, seul le premier billet présenté est accepté.</p>
        <p><strong>3.5 Responsabilité de l'acheteur.</strong> L'acheteur doit vérifier la date, l'heure, le lieu, l'âge minimum et les conditions de l'événement avant d'acheter. Tiketi n'est pas responsable d'un billet perdu, volé ou partagé par l'acheteur.</p>
        <p><strong>3.6 Droit de refuser l'accès.</strong> L'organisateur peut refuser l'entrée à toute personne qui ne respecte pas le règlement de l'événement ou la sécurité, sans remboursement.</p>
      </section>
      <section class="about-card">
        <h3>4. Politique de remboursement et d'annulation</h3>
        <p><strong>4.1 Règle générale.</strong> Les billets ne sont ni repris ni échangés, sauf dans les cas ci-dessous.</p>
        <p><strong>4.2 Événement annulé.</strong> Si l'organisateur annule l'événement, l'acheteur est remboursé du prix du billet dans un délai de 7 jours ouvrables à partir de l'annonce de l'annulation, par mobile money ou sur le moyen de paiement utilisé.</p>
        <p><strong>4.3 Événement reporté.</strong> En cas de report, le billet reste valable pour la nouvelle date. Si l'acheteur ne peut pas y assister, il peut demander un remboursement dans les 7 jours qui suivent l'annonce du report.</p>
        <p><strong>4.4 Modification importante.</strong> Si la date, le lieu ou le contenu principal de l'événement change de façon importante, l'acheteur peut demander un remboursement dans les 7 jours qui suivent l'annonce de la modification.</p>
        <p><strong>4.5 Double paiement ou erreur technique.</strong> Tout paiement en double ou toute erreur technique avérée est remboursé intégralement, frais de service compris.</p>
        <p><strong>4.6 Frais de service.</strong> Les frais de service de 5 % sont remboursés en cas d'annulation de l'événement, de double paiement ou d'erreur technique. Ils ne sont pas remboursés dans les autres cas.</p>
        <p><strong>4.7 Comment demander un remboursement.</strong> Écrivez à l'e-mail ou au numéro WhatsApp de la section 1 avec votre nom, le nom de l'événement, le numéro du billet et la preuve de paiement. Une réponse est donnée sous 3 jours ouvrables.</p>
        <p><strong>4.8 Billet déjà utilisé.</strong> Un billet déjà scanné ne peut pas être remboursé.</p>
        <p><strong>4.9 Délais des opérateurs.</strong> Le délai de 7 jours court à partir de l'acceptation de la demande. Le crédit effectif peut dépendre de l'opérateur de mobile money ou de la banque.</p>
      </section>
      <section class="about-card">
        <h3>5. Politique de confidentialité</h3>
        <p><strong>5.1 Données collectées.</strong> Nom, numéro de téléphone, e-mail, ville, informations de compte, historique d'achats et de billets, données de paiement (traitées par les prestataires de paiement, Tiketi ne conserve pas les numéros complets de carte bancaire), données techniques (appareil, navigateur, adresse IP). Pour les organisateurs : informations sur les événements et listes d'invités.</p>
        <p><strong>5.2 Utilisation.</strong> Ces données servent à créer et gérer votre compte, traiter vos paiements, envoyer vos billets et invitations, contrôler l'accès aux événements, assurer la sécurité, prévenir la fraude, vous contacter (confirmations, changements d'événement, support) et améliorer le service.</p>
        <p><strong>5.3 Partage.</strong> Nous ne vendons pas vos données. Elles peuvent être partagées avec l'organisateur de l'événement auquel vous participez (nom, billet), avec nos prestataires de paiement, d'hébergement et d'envoi de messages, et avec les autorités si la loi l'exige.</p>
        <p><strong>5.4 Listes d'invités.</strong> L'organisateur qui ajoute des invités déclare avoir le droit de partager leurs coordonnées et reste responsable de leur usage. Il ne doit les utiliser que pour l'événement concerné.</p>
        <p><strong>5.5 Conservation.</strong> Les données sont conservées pendant la durée de votre compte et jusqu'à 3 ans après votre dernière activité, ou plus longtemps si la loi l'exige, puis supprimées ou anonymisées.</p>
        <p><strong>5.6 Sécurité.</strong> Nous appliquons des mesures raisonnables pour protéger vos données (accès protégés, connexion sécurisée), mais aucun système n'est totalement infaillible.</p>
        <p><strong>5.7 Vos droits.</strong> Vous pouvez demander l'accès, la correction ou la suppression de vos données, ou vous opposer à certains usages, en écrivant à l'e-mail de la section 1. Nous répondons sous 30 jours.</p>
        <p><strong>5.8 Mineurs.</strong> Tiketi ne s'adresse pas aux personnes de moins de 18 ans sans l'accord d'un parent ou tuteur.</p>
      </section>
      <section class="about-card">
        <h3>6. Politique de cookies</h3>
        <p>Tiketi utilise des cookies et technologies similaires pour garder votre session ouverte, mémoriser vos préférences, mesurer l'audience et améliorer le service. Vous pouvez les refuser ou les supprimer dans les paramètres de votre navigateur, mais certaines fonctions (connexion, achat) pourraient ne plus marcher.</p>
      </section>
      <section class="about-card">
        <h3>7. Modifications</h3>
        <p>Tiketi peut modifier ces textes à tout moment. La date de mise à jour est indiquée en haut. Les modifications importantes seront signalées dans l'application. Continuer à utiliser le service après une modification vaut acceptation.</p>
      </section>
      <section class="about-card">
        <h3>8. Droit applicable et litiges</h3>
        <p>Ces textes sont régis par les lois en vigueur en République démocratique du Congo. En cas de litige, une solution à l'amiable est recherchée d'abord. À défaut, les tribunaux compétents de Kinshasa seront saisis.</p>
        <p><strong>Contact :</strong> e-mail et WhatsApp de la section 1.</p>
      </section>
    </section>`;
}

function renderSupport() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  screenView.innerHTML = `<section class="support-page">
      <div class="support-toolbar"><button class="create-back" type="button" data-support-back aria-label="Retour">‹</button><h1>Assistance</h1></div>
      <p class="support-intro">Choisissez le moyen de contact qui vous convient.</p>
      <div class="support-options">
        <div class="support-option" aria-disabled="true">
          <span class="support-option-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8a15.5 15.5 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1.02-.24 11.4 11.4 0 0 0 3.58.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .57 3.58 1 1 0 0 1-.24 1.02l-2.23 2.2Z"/></svg></span>
          <span class="support-option-copy"><strong>Appeler le service client</strong><small>Coordonnées à renseigner</small></span><span class="support-option-action">Indisponible</span>
        </div>
        <div class="support-option" aria-disabled="true">
          <span class="support-option-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm9 7.2L20 7H4l8 5.2ZM4 18h16v-8.6l-8 5.2-8-5.2V18Z"/></svg></span>
          <span class="support-option-copy"><strong>Envoyer un e-mail</strong><small>Coordonnées à renseigner</small></span><span class="support-option-action">Indisponible</span>
        </div>
        <div class="support-option" aria-disabled="true">
          <span class="support-option-icon whatsapp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a9.8 9.8 0 0 0-8.4 14.8L2.4 22l5.3-1.2A10 10 0 1 0 12 2Zm0 17.8a8 8 0 0 1-4.1-1.1l-.3-.2-3.1.7.7-3-.2-.3A7.8 7.8 0 1 1 12 19.8Zm4.3-5.8c-.2-.1-1.4-.7-1.6-.8s-.4-.1-.5.1-.6.8-.8.9-.3.2-.5.1a6.4 6.4 0 0 1-1.9-1.2 7.2 7.2 0 0 1-1.3-1.6c-.1-.2 0-.3.1-.4l.4-.5.2-.4v-.4c0-.1-.5-1.3-.7-1.8s-.4-.4-.5-.4h-.5c-.2 0-.4.1-.6.3a2.5 2.5 0 0 0-.8 1.9 4.4 4.4 0 0 0 1 2.3 10.1 10.1 0 0 0 3.9 3.5 4.4 4.4 0 0 0 2.7.6 2.3 2.3 0 0 0 1.5-1.1 1.8 1.8 0 0 0 .1-1.1c-.1-.1-.2-.2-.4-.3Z"/></svg></span>
          <span class="support-option-copy"><strong>Écrire sur WhatsApp</strong><small>Coordonnées à renseigner</small></span><span class="support-option-action">Indisponible</span>
        </div>
      </div>
    </section>`;
}

function renderMyEventsContent(events, loading = false, error = "") {
  const content = document.getElementById("my-event-content");
  if (!content) return;
  if (loading) {
    content.innerHTML = '<p class="my-events-feedback" role="status">Chargement de vos événements…</p>';
    return;
  }
  if (error) {
    content.innerHTML = `<p class="my-events-feedback my-events-error" role="alert">${escapeHTML(error)}</p>`;
    return;
  }
  const cards = events.slice().reverse().map((event) => {
    const parsedDate = new Date(`${event.date}T00:00:00`);
    const date = Number.isNaN(parsedDate.getTime())
      ? event.date || ""
      : parsedDate.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    const categories = (Array.isArray(event.ticketCategories) ? event.ticketCategories : []).map((category) => {
      const price = Number(category.price).toLocaleString("fr-FR");
      return `<li><span>${escapeHTML(category.name)}</span><strong>${price} ${event.ticketCurrency === "CDF" ? "FC" : "$"}</strong></li>`;
    }).join("");
    return `<article class="my-event-card">
        <div class="my-event-overview">
          ${renderEventThumbnail(event)}
          <div class="my-event-summary">
            <div class="my-event-meta"><span>${escapeHTML(event.type || "Événement")}</span></div>
            <h2>${escapeHTML(event.title)}</h2>
            <p>${escapeHTML(date)} à ${escapeHTML(event.time || "")}</p>
            <p>${escapeHTML(event.venue || "")}</p>
          </div>
        </div>
        ${categories ? `<ul class="my-event-categories">${categories}</ul>` : ""}
        <div class="my-event-actions">
          <button class="my-event-edit" type="button" data-edit-my-event="${escapeHTML(event.id)}">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>
            Modifier les informations
          </button>
        </div>
      </article>`;
  }).join("");
  content.innerHTML = cards
    ? `<div class="my-event-list">${cards}</div>`
    : '<div class="my-events-empty"><h2>Aucun événement créé</h2></div>';
}

function beginEditingEvent(event) {
  resetEventDraft();
  isEditingEvent = true;
  activeCreatedEventId = event.id;
  selectedEventType = EVENT_TYPES.includes(event.type) ? event.type : "Autre";
  eventDraft.title = event.title || "";
  eventDraft.date = event.date || "";
  eventDraft.time = event.time || "";
  eventDraft.venue = event.venue || "";
  eventDraft.description = event.description || "";
  eventDraft.ticketCurrency = event.ticketCurrency === "CDF" ? "CDF" : "USD";
  eventDraft.coverImagePath = event.coverImagePath || null;
  eventDraft.coverImagePreviewUrl = event.image || (event.coverImagePath ? mediaPublicUrl(event.coverImagePath) : "");
  eventDraft.ticketCategories = (Array.isArray(event.ticketCategories) ? event.ticketCategories : [])
    .map((category) => ({ name: category.name, price: String(category.price), id: category.id }));
}

function renderMyEvents() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  const usesSupabase = Boolean(window.TIKETI_CONFIG && window.TIKETI_CONFIG.supabaseUrl && window.TIKETI_CONFIG.supabaseAnonKey && window.supabase);
  screenView.innerHTML = `<section class="my-events-page">
      <div class="my-events-toolbar"><button class="create-back" type="button" data-my-events-back aria-label="Retour">‹</button><h1>Mes événements</h1></div>
      <div id="my-event-content" aria-live="polite"></div>
      <button class="my-events-create" type="button" data-my-events-create>Créer un événement</button>
    </section>`;
  renderMyEventsContent(createdEvents, usesSupabase);
  loadOrganizerEventsForScan();
}

function renderEventThumbnail(event) {
  const eventLabel = event.type || event.c || "";
  const eventType = EVENT_TYPES.find((type) => eventLabel.toLocaleLowerCase("fr").startsWith(type.toLocaleLowerCase("fr"))) || "Autre";
  const visualEvent = EV.find((item) => item.c.toLocaleLowerCase("fr").startsWith(eventType.toLocaleLowerCase("fr"))) || EV[0];
  const artwork = event.image
    ? `<img src="${escapeHTML(event.image)}" alt="" loading="lazy" decoding="async">`
    : `<span class="event-thumbnail-icon">${EVENT_TYPE_ICONS[eventType]}</span>`;
  return `<div class="event-thumbnail" style="--event-gradient:${event.g || visualEvent.g}" aria-hidden="true">${artwork}</div>`;
}

function renderMyInvitations() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  const invitations = notifications.filter((notification) => notification.invitationStatus);
  const cards = invitations.map((invitation) => {
    const event = EV.find((item) => item.id === invitation.eventId);
    if (!event) return "";
    const statusLabels = { pending: "En attente", accepted: "Acceptée", declined: "Refusée" };
    const response = invitation.invitationStatus === "pending"
      ? `<div class="my-invitation-actions">
          <button type="button" data-invitation-decision="accepted" data-invitation-id="${invitation.id}">Accepter</button>
          <button type="button" data-invitation-decision="declined" data-invitation-id="${invitation.id}">Refuser</button>
        </div>`
      : `<p class="my-invitation-response" role="status">Votre réponse : <strong>${statusLabels[invitation.invitationStatus]}</strong></p>`;
    return `<article class="my-invitation-card">
        <div class="my-invitation-meta"><span>Invitation reçue ${escapeHTML(invitation.time)}</span><span class="my-invitation-status ${invitation.invitationStatus}">${statusLabels[invitation.invitationStatus]}</span></div>
        <div class="my-invitation-overview">
          ${renderEventThumbnail(event)}
          <div class="my-invitation-summary">
            <h2>${escapeHTML(event.t)}</h2>
            <p>${escapeHTML(event.d)}</p>
            <p>${escapeHTML(event.l)}, Kinshasa</p>
          </div>
        </div>
        ${response}
      </article>`;
  }).join("");
  screenView.innerHTML = `<section class="my-invitations-page">
      <div class="my-invitations-toolbar"><button class="create-back" type="button" data-my-invitations-back aria-label="Retour">‹</button><h1>Mes invitations</h1></div>
      ${cards ? `<div class="my-invitation-list">${cards}</div>` : `<div class="my-invitations-empty"><h2>Aucune invitation reçue</h2><p>Les invitations qui vous seront adressées apparaîtront ici.</p></div>`}
    </section>`;
}

function renderCreateEvent() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  const totalSteps = isEditingEvent ? 3 : 4;
  const steps = Array.from({ length: totalSteps }, (_, index) => index + 1).map((step) => `<span class="create-step ${step === createStep ? "active" : step < createStep ? "done" : ""}" ${step === createStep ? 'aria-current="step"' : ""}>${step}</span>${step < totalSteps ? `<span class="create-step-line ${step < createStep ? "done" : ""}"></span>` : ""}`).join("");
  let content = "";
  if (createStep === 1) {
    content = `<h2>Type d’événement</h2><div class="create-type-grid">${EVENT_TYPES.map((type) => `<button class="create-type ${type === selectedEventType ? "selected" : ""}" type="button" data-event-type="${escapeHTML(type)}" aria-pressed="${type === selectedEventType}">
      <span class="create-type-icon">${EVENT_TYPE_ICONS[type]}</span><span>${escapeHTML(type)}</span>
    </button>`).join("")}</div>`;
  } else if (createStep === 2) {
    content = `<h2>Informations de l’événement</h2>
      <div class="create-form">
        <label class="create-field">Nom de l’événement<input data-event-field="title" type="text" value="${escapeHTML(eventDraft.title)}" placeholder="Ex. Concert Live" required></label>
        <div class="create-date-row">
          <label class="create-field">Date<input data-event-field="date" type="date" value="${escapeHTML(eventDraft.date)}" required></label>
          <label class="create-field">Heure<input data-event-field="time" type="time" value="${escapeHTML(eventDraft.time)}" required></label>
        </div>
        <label class="create-field">Lieu<input data-event-field="venue" type="text" value="${escapeHTML(eventDraft.venue)}" placeholder="Adresse ou salle" required></label>
        <label class="create-field">Description<textarea data-event-field="description" placeholder="Présentez votre événement">${escapeHTML(eventDraft.description)}</textarea></label>
        <label class="create-field">Image de couverture (facultatif)
          <input data-media-upload="cover" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif">
          <small>Choisissez une image sur votre téléphone ou ordinateur (8 Mo maximum).</small>
        </label>
        ${eventDraft.coverImagePreviewUrl ? `<div class="media-preview"><img src="${escapeHTML(eventDraft.coverImagePreviewUrl)}" alt="Aperçu de l’image de couverture"><button class="media-remove" type="button" data-remove-media="cover">Retirer l’image</button></div>` : ""}
      </div>`;
  } else if (isEditingEvent && createStep === 3) {
    content = `<h2>Vérifiez les modifications</h2>
      <div class="create-summary">
        <p>Type : <strong>${escapeHTML(selectedEventType)}</strong></p>
        <p>Événement : <strong>${escapeHTML(eventDraft.title)}</strong></p>
        <p>Date : <strong>${escapeHTML(eventDraft.date)} à ${escapeHTML(eventDraft.time)}</strong></p>
        <p>Lieu : <strong>${escapeHTML(eventDraft.venue)}</strong></p>
        ${eventDraft.coverImagePreviewUrl ? `<div class="media-preview"><img src="${escapeHTML(eventDraft.coverImagePreviewUrl)}" alt="Aperçu de l’image de couverture"></div>` : ""}
        ${eventDraft.description ? `<p>${escapeHTML(eventDraft.description)}</p>` : ""}
        <p class="create-notice">Les catégories et les prix des billets resteront inchangés.</p>
      </div>`;
  } else if (createStep === 3) {
    content = `<h2>Catégories de billets</h2>
      <label class="create-field">Devise des prix
        <select data-ticket-currency>
          <option value="USD" ${eventDraft.ticketCurrency === "USD" ? "selected" : ""}>Dollar américain (USD $)</option>
          <option value="CDF" ${eventDraft.ticketCurrency === "CDF" ? "selected" : ""}>Franc congolais (CDF FC)</option>
        </select>
      </label>
      <div class="create-ticket-editor">${eventDraft.ticketCategories.map((category, index) => `
        <div class="create-ticket-row">
          <label class="create-field">Catégorie ${index + 1}
            <input data-ticket-category="${index}" data-ticket-field="name" type="text" value="${escapeHTML(category.name)}" placeholder="Ex. VIP" required>
          </label>
          <label class="create-field">Prix (${eventDraft.ticketCurrency === "CDF" ? "FC" : "$"})
            <input data-ticket-category="${index}" data-ticket-field="price" type="number" min="1" step="1" value="${escapeHTML(category.price)}" required>
          </label>
          <button class="create-ticket-remove" type="button" data-remove-ticket-category="${index}" aria-label="Supprimer la catégorie ${index + 1}" ${eventDraft.ticketCategories.length === 1 ? "disabled" : ""}>×</button>
        </div>`).join("")}
      </div>
      <button class="create-ticket-add" type="button" data-add-ticket-category>Ajouter une catégorie</button>
      `;
  } else {
    content = `<h2>Vérifiez votre événement</h2>
      <div class="create-summary">
        <p>Type : <strong>${escapeHTML(selectedEventType)}</strong></p>
        <p>Événement : <strong>${escapeHTML(eventDraft.title)}</strong></p>
        <p>Date : <strong>${escapeHTML(eventDraft.date)} à ${escapeHTML(eventDraft.time)}</strong></p>
        <p>Lieu : <strong>${escapeHTML(eventDraft.venue)}</strong></p>
        ${eventDraft.coverImagePreviewUrl ? `<div class="media-preview"><img src="${escapeHTML(eventDraft.coverImagePreviewUrl)}" alt="Aperçu de l’image de couverture"></div>` : ""}
        <p>Catégories de billets :</p>
        <ul class="create-summary-list">${eventDraft.ticketCategories.map((category) => `<li><span>${escapeHTML(category.name)}</span><strong>${formatTicketPrice(category.price)}</strong></li>`).join("")}</ul>
        ${eventDraft.description ? `<p>${escapeHTML(eventDraft.description)}</p>` : ""}
      </div>
      `;
  }
  screenView.innerHTML = `<section class="create-event">
      <div class="create-toolbar"><button class="create-back" type="button" data-create-back aria-label="Retour">‹</button><h1>${isEditingEvent ? "Modifier l’événement" : "Créer un événement"}</h1></div>
      <div class="create-steps" aria-label="Étape ${createStep} sur ${totalSteps}">${steps}</div>
      ${content}
      <button class="create-next" type="button" data-create-next>${isEditingEvent && createStep === 3 ? "Enregistrer les modifications" : !isEditingEvent && createStep === 4 ? "Publier l’événement" : "Suivant"}</button>
    </section>`;
}

const TEMPLATE_FONTS = new Set(["Ubuntu", "Roboto", "Arial", "Georgia", "Times New Roman"]);

function templateCoordinate(value, fallback) {
  const coordinate = Number(value);
  return Number.isFinite(coordinate) ? Math.min(100, Math.max(0, coordinate)) : fallback;
}

function templateColor(value, fallback) {
  return typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
    ? value
    : fallback;
}

function templateImageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const source = value.trim();
  if (/^https:\/\//i.test(source) || /^blob:/i.test(source)
      || /^data:image\/(?:jpeg|png|webp|avif);base64,/i.test(source)) return source;
  if (source.startsWith("/") || source.startsWith("./") || source.startsWith("../") || source.startsWith("assets/")) {
    return new URL(source, location.href).href;
  }
  const result = checkoutClient().storage.from("templates").getPublicUrl(source);
  return result.data && result.data.publicUrl ? result.data.publicUrl : "";
}

function invalidateInvitationPdfFiles() {
  invitationPdfFiles.clear();
  invitationPdfProgress = { current: 0, total: 0, error: "" };
  guestSendPendingConfirmation.clear();
}

function renderInvitationTemplate(template, inviteName = "Nom de l’invité", rootId = "invite-card", imageLoading = "eager") {
  if (!template || !Array.isArray(template.elements)) {
    throw new Error("Le modèle d’invitation est invalide.");
  }
  const background = templateColor(template.fond, "#fffdf6");
  const backgroundImage = templateImageUrl(template.image_fond);
  const elements = template.elements.map((element) => {
    if (!element || typeof element !== "object") return "";
    const x = templateCoordinate(element.x, 50);
    const y = templateCoordinate(element.y, 50);
    const id = typeof element.id === "string" ? element.id : "";
    const elementId = escapeHTML(id);
    if (element.type === "image") {
      const source = templateImageUrl(element.src);
      if (!source) return "";
      const width = templateCoordinate(element.largeur, 20);
      return `<img class="invite-template-element invite-template-image" data-element-id="${elementId}" src="${escapeHTML(source)}" alt="" loading="${imageLoading}" decoding="async" crossorigin="anonymous" style="left:${x}%;top:${y}%;width:${width}%">`;
    }
    if (element.type !== "texte" && element.type !== "invite") return "";
    const size = Number(element.taille);
    const fontSize = Number.isFinite(size) ? Math.min(120, Math.max(6, size)) : 18;
    const font = TEMPLATE_FONTS.has(element.police) ? element.police : "Roboto";
    const color = templateColor(element.couleur, "#5a4630");
    const value = element.type === "invite"
      ? inviteName
      : String(element.valeur === undefined || element.valeur === null ? "" : element.valeur);
    const dataName = id === "noms" ? "data-preview-names" : "";
    const dataMessage = id === "message" ? "data-preview-message" : "";
    const classNames = [
      "invite-template-element",
      "invite-template-text",
      element.type === "invite" ? "invite-template-guest" : "",
      id === "titre" ? "invite-template-title" : "",
      id === "noms" ? "invite-template-names" : ""
    ].filter(Boolean).join(" ");
    return `<div class="${classNames}" data-element-id="${elementId}" data-element-type="${element.type}" ${dataName} ${dataMessage} style="left:${x}%;top:${y}%;--template-font-size:${fontSize};--template-font:'${font}';--template-color:${color}">${escapeHTML(value)}</div>`;
  }).join("");
  return `<article class="invite-template" id="${escapeHTML(rootId)}" style="--template-background:${background};--invite-a:${templateColor(template.couleur, "#b7793e")}">
    ${backgroundImage ? `<img class="invite-template-background" src="${escapeHTML(backgroundImage)}" alt="" loading="${imageLoading}" crossorigin="anonymous" decoding="async">` : ""}
    ${elements}
  </article>`;
}

const INVITATION_TEMPLATE_CATEGORIES = [
  { value: "all", label: "Tous" },
  { value: "mariage", label: "Mariage" },
  { value: "église", label: "Église" },
  { value: "anniversaire", label: "Anniversaire" },
  { value: "conférence", label: "Conférence" },
  { value: "concert", label: "Concert" },
  { value: "mine", label: "Mes modèles" }
];

function cloneInvitationTemplate(template) {
  return JSON.parse(JSON.stringify(template));
}

function selectInvitationTemplate(template) {
  selectedInvitationTemplate = template;
  invitationTemplateDraft = cloneInvitationTemplate(template);
  invitationUndoStack = [];
  invitationRedoStack = [];
  invitePaletteChanged = false;
  invalidateInvitationPdfFiles();
  const matchingPalette = Object.entries(INVITE_PALETTES)
    .find(([, palette]) => palette[1].toLowerCase() === String(template.fond).toLowerCase());
  if (matchingPalette) invitePalette = matchingPalette[0];
}

function createBlankInvitationTemplate() {
  const template = {
    id: `draft-${Date.now()}`,
    nom: "Nouveau modèle",
    categorie: "mariage",
    fond: "#fffdf6",
    image_fond: "",
    couleur: "#b7793e",
    elements: [
      { type: "texte", id: "titre", valeur: "Célébrons ensemble", x: 50, y: 30, police: "Ubuntu", taille: 32, couleur: "#1d2c40" },
      { type: "texte", id: "noms", valeur: inviteNames, x: 50, y: 45, police: "Ubuntu", taille: 26, couleur: "#b7793e" },
      { type: "invite", id: "nom_invite", x: 50, y: 62, police: "Roboto", taille: 18, couleur: "#5a4630" },
      { type: "texte", id: "message", valeur: inviteMessage, x: 50, y: 78, police: "Roboto", taille: 14, couleur: "#263449" }
    ],
    cree_par: invitationTemplatesOwnerId,
    public: false
  };
  selectInvitationTemplate(template);
  renderInviteDesign();
}

function renderInvitationTemplateGallery() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  const isMine = invitationTemplateCategory === "mine";
  const templates = invitationTemplates.filter((template) => {
    if (isMine) return !template.public && template.cree_par === invitationTemplatesOwnerId;
    return template.public && (invitationTemplateCategory === "all" || template.categorie === invitationTemplateCategory);
  });
  const canCreateTemplate = Boolean(invitationTemplatesOwnerId);
  let content = "";
  if (invitationTemplatesLoadState === "loading" || invitationTemplatesLoadState === "idle") {
    content = '<p class="template-gallery-message" role="status">Chargement des modèles…</p>';
  } else if (invitationTemplatesLoadState === "error") {
    content = `<div class="template-gallery-message" role="alert">${escapeHTML(invitationTemplatesLoadError)}<button class="template-gallery-retry" type="button" data-template-retry>Réessayer</button></div>`;
  } else if (isMine && !invitationTemplatesOwnerId) {
    content = '<p class="template-gallery-message">Connectez-vous pour consulter vos modèles personnels.</p>';
  } else if (!templates.length) {
    content = `<p class="template-gallery-message">${isMine ? "Vous n’avez pas encore enregistré de modèle personnel." : "Aucun modèle disponible dans cette catégorie."}</p>`;
  } else {
    content = `<div class="template-gallery-list">${templates.map((template) => `
      <article class="template-gallery-card">
        <div class="template-gallery-preview">${renderInvitationTemplate(template, "Nom de l’invité", `template-${template.id}`, "lazy")}</div>
        <h2>${escapeHTML(template.nom)}</h2>
        <p>${escapeHTML(template.categorie)}</p>
        <button class="template-gallery-select" type="button" data-use-template="${escapeHTML(template.id)}">Utiliser ce modèle</button>
      </article>`).join("")}</div>`;
  }
  screenView.innerHTML = `<section class="template-gallery-page">
    <div class="template-gallery-toolbar">
      <button class="create-back" type="button" data-template-gallery-back aria-label="Retour à l’événement">‹</button>
      <h1>Choisir un modèle d’invitation</h1>
    </div>
    <div class="template-gallery-categories" aria-label="Catégories de modèles">
      ${INVITATION_TEMPLATE_CATEGORIES.map((category) => `<button class="template-gallery-category ${category.value === invitationTemplateCategory ? "selected" : ""}" type="button" data-template-category="${category.value}" aria-pressed="${category.value === invitationTemplateCategory}">${category.label}</button>`).join("")}
    </div>
    ${content}
    ${canCreateTemplate ? '<button class="template-gallery-create" type="button" data-create-blank-template>Créer un modèle vierge</button>' : ""}
  </section>`;

  if (invitationTemplatesLoadState === "idle") loadInvitationTemplates();
}

async function loadInvitationTemplates() {
  const requestId = ++invitationTemplatesLoadSequence;
  invitationTemplatesLoadState = "loading";
  invitationTemplatesLoadError = "";
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    if (requestId !== invitationTemplatesLoadSequence) return;
    const ownerId = sessionResult.data.session ? sessionResult.data.session.user.id : null;
    invitationTemplatesAdmin = Boolean(sessionResult.data.session
      && sessionResult.data.session.user.app_metadata
      && sessionResult.data.session.user.app_metadata.role === "admin");
    const result = await client.from("templates")
      .select("id,nom,categorie,fond,image_fond,elements,cree_par,public,created_at")
      .order("created_at", { ascending: false });
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw new Error("Réponse invalide lors du chargement des modèles.");
    const invalidTemplate = result.data.find((template) =>
      !template || typeof template.id !== "string" || typeof template.nom !== "string"
      || typeof template.categorie !== "string" || typeof template.fond !== "string"
      || !Array.isArray(template.elements) || typeof template.public !== "boolean"
    );
    if (invalidTemplate) throw new Error("Un modèle enregistré contient des données invalides.");
    if (requestId !== invitationTemplatesLoadSequence) return;
    invitationTemplates = result.data;
    invitationTemplatesOwnerId = ownerId;
    invitationTemplatesLoadState = "loaded";
  } catch (error) {
    if (requestId !== invitationTemplatesLoadSequence) return;
    invitationTemplatesLoadState = "error";
    invitationTemplatesLoadError = error.message || "Impossible de charger les modèles.";
    console.error("Chargement de la galerie d’invitations impossible.", error);
  }
  const params = new URLSearchParams(location.search);
  if (params.get("screen") === "invite-design" && !selectedInvitationTemplate) {
    renderInvitationTemplateGallery();
  }
}

function currentInvitationTemplate() {
  if (!invitationTemplateDraft) throw new Error("Choisissez un modèle avant de continuer.");
  return cloneInvitationTemplate(invitationTemplateDraft);
}

function validateTemplateImageFile(file) {
  const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  if (!file || !allowedTypes.has(file.type)) {
    throw new Error("Choisissez une image JPEG, PNG, WebP ou AVIF.");
  }
  if (file.size > 8 * 1024 * 1024) throw new Error("L’image ne doit pas dépasser 8 Mo.");
}

async function uploadInvitationTemplateImage(file) {
  validateTemplateImageFile(file);
  const sessionResult = await checkoutClient().auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  const user = sessionResult.data.session && sessionResult.data.session.user;
  if (!user) throw new Error("Connectez-vous pour enregistrer les images du modèle.");
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" }[file.type];
  const randomPart = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, "0")).join("");
  const path = `${user.id}/${Date.now()}-${randomPart}.${extension}`;
  const result = await checkoutClient().storage.from("templates").upload(path, file, {
    cacheControl: "31536000",
    contentType: file.type,
    upsert: false
  });
  if (result.error) throw result.error;
  return path;
}

async function saveInvitationTemplate(form) {
  const status = form.querySelector("[data-template-save-status]");
  const button = form.querySelector('[type="submit"]');
  if (button) button.disabled = true;
  if (status) status.textContent = "Enregistrement…";
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    const user = sessionResult.data.session && sessionResult.data.session.user;
    if (!user) throw new Error("Connectez-vous pour enregistrer un modèle.");
    const isAdmin = Boolean(user.app_metadata && user.app_metadata.role === "admin");
    const name = form.elements.namedItem("templateName").value.trim();
    const category = form.elements.namedItem("templateCategory").value;
    const publishField = form.elements.namedItem("templatePublic");
    const isPublic = Boolean(publishField && publishField.checked);
    if (!name) throw new Error("Indiquez le nom du modèle.");
    if (!INVITATION_TEMPLATE_CATEGORIES.some((item) => item.value === category && item.value !== "all" && item.value !== "mine")) {
      throw new Error("Choisissez une catégorie valide.");
    }
    if (isPublic && !isAdmin) throw new Error("Seul un administrateur peut enregistrer un modèle public.");
    const draft = cloneInvitationTemplate(invitationTemplateDraft);
    if (!draft.elements.some((element) => element && element.type === "invite")) {
      throw new Error("Gardez au moins une zone « nom de l’invité » pour personnaliser chaque PDF.");
    }
    const values = {
      nom: name,
      categorie: category,
      fond: templateColor(draft.fond, "#fffdf6"),
      image_fond: draft.image_fond || null,
      elements: draft.elements,
      public: isPublic
    };
    const selectedIsStored = selectedInvitationTemplate && selectedInvitationTemplate.id
      && !String(selectedInvitationTemplate.id).startsWith("draft-");
    const canUpdateSelected = selectedIsStored && (
      (!selectedInvitationTemplate.public && selectedInvitationTemplate.cree_par === user.id && (!isPublic || isAdmin))
      || (selectedInvitationTemplate.public && isPublic && isAdmin)
    );
    const query = canUpdateSelected
      ? client.from("templates").update(values).eq("id", selectedInvitationTemplate.id)
      : client.from("templates").insert({ ...values, cree_par: user.id });
    const result = await query.select("id,nom,categorie,fond,image_fond,elements,cree_par,public,created_at").single();
    if (result.error) throw result.error;
    if (!result.data || typeof result.data.id !== "string") throw new Error("Le modèle a été enregistré sans identifiant valide.");
    invitationTemplates = [result.data, ...invitationTemplates.filter((item) => item.id !== result.data.id)];
    invitationTemplatesOwnerId = user.id;
    invitationTemplatesAdmin = isAdmin;
    selectInvitationTemplate(result.data);
    if (status) status.textContent = "Modèle enregistré.";
    toast(isPublic ? "Modèle public enregistré." : "Modèle enregistré dans vos modèles.");
    renderInviteDesign();
  } catch (error) {
    if (status) status.textContent = error.message || "Impossible d’enregistrer le modèle.";
    console.error("Enregistrement du modèle d’invitation impossible.", error);
  } finally {
    if (button && button.isConnected) button.disabled = false;
  }
}

function captureInvitationEditorState() {
  return {
    template: cloneInvitationTemplate(invitationTemplateDraft),
    palette: invitePalette,
    paletteChanged: invitePaletteChanged
  };
}

function recordInvitationEditorChange() {
  if (!invitationTemplateDraft) return;
  invitationUndoStack.push(captureInvitationEditorState());
  if (invitationUndoStack.length > 50) invitationUndoStack.shift();
  invitationRedoStack = [];
  invalidateInvitationPdfFiles();
}

function restoreInvitationEditorState(state) {
  invitationTemplateDraft = cloneInvitationTemplate(state.template);
  invitePalette = state.palette;
  invitePaletteChanged = state.paletteChanged;
  renderInviteDesign();
}

function refreshInvitationTemplatePreview() {
  const current = screenView.querySelector("#invite-card");
  if (!current) return;
  const container = document.createElement("div");
  container.innerHTML = renderInvitationTemplate(currentInvitationTemplate());
  if (container.firstElementChild) current.replaceWith(container.firstElementChild);
}

function updateInvitationEditorHistoryButtons() {
  const undo = screenView.querySelector("[data-template-undo]");
  const redo = screenView.querySelector("[data-template-redo]");
  if (undo) undo.disabled = invitationUndoStack.length === 0;
  if (redo) redo.disabled = invitationRedoStack.length === 0;
}

function updateInvitationTemplateField(target) {
  if (!invitationTemplateDraft) return false;
  if (target.hasAttribute("data-template-background-color")) {
    if (invitationTemplateDraft.fond === target.value) return false;
    recordInvitationEditorChange();
    invitationTemplateDraft.fond = templateColor(target.value, invitationTemplateDraft.fond);
  } else if (target.dataset.templateElementField) {
    const index = Number(target.dataset.templateElementIndex);
    const element = invitationTemplateDraft.elements[index];
    if (!element) return false;
    const field = target.dataset.templateElementField;
    let value = target.value;
    if (field === "taille") value = Math.min(120, Math.max(6, Number(value) || 18));
    if (field === "couleur") value = templateColor(value, element.couleur || "#5a4630");
    if (field === "police" && !TEMPLATE_FONTS.has(value)) return false;
    if (element[field] === value) return false;
    recordInvitationEditorChange();
    element[field] = value;
  } else {
    return false;
  }
  updateInvitationEditorHistoryButtons();
  refreshInvitationTemplatePreview();
  return true;
}

function renderInvitationTemplateEditor(template) {
  const elements = template.elements.map((element, index) => {
    if (!element || typeof element !== "object") return "";
    const commonControls = `
      <label>Couleur
        <input type="color" value="${templateColor(element.couleur, "#5a4630")}" data-template-element-index="${index}" data-template-element-field="couleur">
      </label>
      <label>Police
        <select data-template-element-index="${index}" data-template-element-field="police">
          ${Array.from(TEMPLATE_FONTS).map((font) => `<option value="${escapeHTML(font)}" ${font === element.police ? "selected" : ""}>${escapeHTML(font)}</option>`).join("")}
        </select>
      </label>
      <label>Taille
        <input type="number" min="6" max="120" value="${Number.isFinite(Number(element.taille)) ? Math.min(120, Math.max(6, Number(element.taille))) : 18}" data-template-element-index="${index}" data-template-element-field="taille">
      </label>`;
    if (element.type === "texte" || element.type === "invite") {
      const inviteSlotCount = template.elements.filter((item) => item && item.type === "invite").length;
      return `<article class="template-editor-element">
        <div class="template-editor-element-heading"><strong>${element.type === "invite" ? "Nom de l’invité" : `Texte ${index + 1}`}</strong>
          <button type="button" class="template-editor-remove" data-remove-template-element="${index}" ${element.type === "invite" && inviteSlotCount <= 1 ? "disabled title=\"Gardez une zone pour le nom de chaque invité\"" : ""}>Supprimer</button>
        </div>
        ${element.type === "texte" ? `<label>Contenu
          <textarea data-template-element-index="${index}" data-template-element-field="valeur">${escapeHTML(element.valeur || "")}</textarea>
        </label>` : '<p class="template-editor-hint">Cette zone sera remplacée par le nom de chaque invité lors de l’export PDF.</p>'}
        <div class="template-editor-controls">${commonControls}</div>
      </article>`;
    }
    if (element.type === "image") {
      const source = templateImageUrl(element.src);
      return `<article class="template-editor-element">
        <div class="template-editor-element-heading"><strong>Photo ou logo ${index + 1}</strong><button type="button" class="template-editor-remove" data-remove-template-element="${index}">Supprimer</button></div>
        ${source ? `<img class="template-editor-image-preview" src="${escapeHTML(source)}" alt="Aperçu de l’image du modèle">` : '<p class="template-editor-hint">Aucune image sélectionnée.</p>'}
        <label>Remplacer l’image
          <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" data-template-image-index="${index}">
        </label>
      </article>`;
    }
    return "";
  }).join("");
  const categories = INVITATION_TEMPLATE_CATEGORIES.filter((category) => category.value !== "all" && category.value !== "mine");
  return `<section class="invite-editor">
      <div class="template-editor-heading">
        <h2>Personnaliser le modèle</h2>
        <div class="template-editor-history">
          <button type="button" data-template-undo ${invitationUndoStack.length ? "" : "disabled"}>Annuler</button>
          <button type="button" data-template-redo ${invitationRedoStack.length ? "" : "disabled"}>Rétablir</button>
        </div>
      </div>
      <label class="invite-field">Couleur du fond
        <input type="color" value="${templateColor(template.fond, "#fffdf6")}" data-template-background-color>
      </label>
      <label class="invite-field">Photo de fond
        <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" data-template-background-image>
      </label>
      ${template.image_fond ? `<div class="media-preview"><img src="${escapeHTML(templateImageUrl(template.image_fond))}" alt="Aperçu du fond du modèle"><button type="button" class="media-remove" data-remove-template-background>Retirer le fond</button></div>` : ""}
      <div class="template-editor-elements">${elements}</div>
      <form class="template-save-form" data-template-save-form>
        <h3>Enregistrer ce modèle</h3>
        <label>Nom du modèle<input name="templateName" type="text" value="${escapeHTML(template.nom || "")}" maxlength="100" required></label>
        <label>Catégorie<select name="templateCategory" required>${categories.map((category) => `<option value="${category.value}" ${category.value === template.categorie ? "selected" : ""}>${category.label}</option>`).join("")}</select></label>
        ${invitationTemplatesAdmin ? `<label class="template-public-toggle"><input name="templatePublic" type="checkbox" ${template.public ? "checked" : ""}> Enregistrer comme modèle public</label>` : ""}
        <button type="submit" class="template-save-button">${invitationTemplatesAdmin ? "Enregistrer comme modèle" : "Enregistrer dans mes modèles"}</button>
        <p data-template-save-status role="status"></p>
      </form>
    </section>`;
}

function renderInviteDesign() {
  if (!selectedInvitationTemplate || !invitationTemplateDraft) {
    renderInvitationTemplateGallery();
    return;
  }
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  const template = currentInvitationTemplate();
  const selectedPalette = invitePaletteChanged
    ? invitePalette
    : Object.entries(INVITE_PALETTES).find(([, palette]) => palette[1].toLowerCase() === String(template.fond).toLowerCase())?.[0];
  const accessCodeMarkup = activeCreatedEventId !== null && generatedEventScanCodeId === activeCreatedEventId
    ? `<section class="scan-generated-code" role="status"><strong>Code d’accès de l’équipe d’accueil</strong><code>${escapeHTML(generatedEventScanCode)}</code><p>Partagez ce code uniquement avec les membres de l’équipe. Il expirera dans 7 jours.</p><button class="scan-access-secondary" type="button" data-manage-scan="${escapeHTML(activeCreatedEventId)}">Gérer l’équipe</button></section>`
    : "";
  screenView.innerHTML = `<section class="invite-design">
      <div class="invite-toolbar"><button class="create-back" type="button" data-invite-back aria-label="Retour">‹</button><h1>Personnaliser votre invitation</h1><button class="template-change" type="button" data-invite-templates>Changer de modèle</button></div>
      ${renderInvitationTemplate(template)}
      ${accessCodeMarkup}
      <section class="invite-editor">
        <h2>Choisissez une couleur</h2>
        <div class="invite-palette" aria-label="Couleur de l’invitation">
          ${Object.entries(INVITE_PALETTES).map(([name, palette]) => `<button class="invite-color ${name === selectedPalette ? "selected" : ""}" type="button" data-invite-color="${name}" aria-label="Couleur ${name}" aria-pressed="${name === selectedPalette}" style="--swatch:${palette[0]}"></button>`).join("")}
        </div>
      </section>
      ${renderInvitationTemplateEditor(template)}
      <button class="create-next" type="button" data-invite-save>Continuer vers la liste des invités</button>
    </section>`;
}

async function shareContent(title, text, url, copiedMessage) {
  if (navigator.share) {
    const data = { title, text };
    if (url) data.url = url;
    await navigator.share(data);
    return;
  }
  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    throw new Error("Le partage n’est pas pris en charge sur cet appareil.");
  }
  await navigator.clipboard.writeText(url ? `${text}\n${url}` : text);
  toast(copiedMessage);
}

async function createInvitationPdf(guest) {
  const width = 1240;
  const height = 1754;
  if (!window.html2canvas || !window.jspdf || typeof window.jspdf.jsPDF !== "function") {
    throw new Error("Les outils PDF ne sont pas chargés. Vérifiez votre connexion puis réessayez.");
  }
  const renderer = document.createElement("div");
  renderer.innerHTML = renderInvitationTemplate(
    currentInvitationTemplate(),
    "Nom de l’invité",
    `invite-pdf-${String(guest.id).replace(/[^a-z0-9-]/gi, "")}`,
    "eager"
  );
  const clone = renderer.firstElementChild;
  if (!clone) throw new Error("Le modèle d’invitation n’a pas pu être rendu.");
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;
  clone.style.aspectRatio = "auto";
  clone.querySelectorAll('[data-element-type="invite"]').forEach((element) => {
    element.textContent = guest.name;
  });
  if (!clone.querySelector('[data-element-type="invite"]')) {
    throw new Error("Le modèle doit garder une zone « nom de l’invité ».");
  }
  const container = document.createElement("div");
  container.className = "invite-pdf-render-root";
  container.appendChild(clone);
  document.body.appendChild(container);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await Promise.all(Array.from(clone.querySelectorAll("img")).map(async (image) => {
      if (!image.complete) {
        await new Promise((resolve, reject) => {
          image.addEventListener("load", resolve, { once: true });
          image.addEventListener("error", () => reject(new Error("Une image du modèle n’a pas pu être chargée.")), { once: true });
        });
      }
      if (!image.naturalWidth) throw new Error("Une image du modèle n’a pas pu être chargée.");
      if (typeof image.decode === "function") await image.decode();
    }));
    const canvas = await window.html2canvas(clone, {
      scale: 1,
      width,
      height,
      windowWidth: width,
      windowHeight: height,
      backgroundColor: null,
      useCORS: true,
      allowTaint: false,
      logging: false
    });
    if (canvas.width !== width || canvas.height !== height) {
      throw new Error("Le rendu PDF n’a pas la taille attendue.");
    }
    const imageData = canvas.toDataURL("image/jpeg", 0.94);
    if (!imageData || imageData === "data:,") throw new Error("Impossible de convertir le modèle en image PDF.");
    const pdf = new window.jspdf.jsPDF({ orientation: "portrait", unit: "mm", format: "a5", compress: true });
    pdf.addImage(imageData, "JPEG", 0, 0, 148, 210, undefined, "FAST");
    return pdf.output("blob");
  } finally {
    container.remove();
  }
}

function invitationFilename(guest) {
  const eventTitle = eventDraft.title || selectedEventType;
  const slug = eventTitle.toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const guestSlug = guest && guest.name
    ? `-${guest.name.toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
    : "";
  return `invitation-${slug || "tiketi"}${guestSlug}.pdf`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function generateGuestInvitationPdfs() {
  const guestSnapshot = guests.slice();
  if (!guestSnapshot.length) throw new Error("Ajoutez au moins un invité avant de générer les PDF.");
  if (invitationPdfGenerationInProgress) return;
  invitationPdfFiles.clear();
  guestSendPendingConfirmation.clear();
  invitationPdfGenerationInProgress = true;
  invitationPdfProgress = { current: 0, total: guestSnapshot.length, error: "" };
  renderSendInvitations();
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    for (let index = 0; index < guestSnapshot.length; index += 1) {
      if (new URLSearchParams(location.search).get("screen") !== "send-invitations") return;
      const guest = guestSnapshot[index];
      const blob = await createInvitationPdf(guest);
      if (new URLSearchParams(location.search).get("screen") !== "send-invitations") return;
      const file = typeof File === "function"
        ? new File([blob], invitationFilename(guest), { type: "application/pdf" })
        : blob;
      invitationPdfFiles.set(String(guest.id), file);
      invitationPdfProgress.current = index + 1;
      const progress = screenView.querySelector("[data-pdf-progress]");
      if (progress) {
        progress.value = invitationPdfProgress.current;
        progress.max = invitationPdfProgress.total;
        progress.setAttribute("aria-valuenow", String(invitationPdfProgress.current));
      }
      const label = screenView.querySelector("[data-pdf-progress-label]");
      if (label) label.textContent = `${invitationPdfProgress.current} / ${invitationPdfProgress.total} PDF généré${invitationPdfProgress.total === 1 ? "" : "s"}`;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  } catch (error) {
    invitationPdfProgress.error = error.message || "Impossible de générer les PDF.";
    console.error("Génération séquentielle des invitations impossible.", error);
    throw error;
  } finally {
    invitationPdfGenerationInProgress = false;
    if (new URLSearchParams(location.search).get("screen") === "send-invitations") renderSendInvitations();
  }
}

function invitationShareText(guest) {
  const title = eventDraft.title || selectedEventType;
  const date = eventDraft.date || "";
  const time = eventDraft.time || "";
  const venue = eventDraft.venue || "";
  const messageElement = invitationTemplateDraft && invitationTemplateDraft.elements
    .find((element) => element && element.type === "texte" && element.id === "message");
  const message = messageElement && typeof messageElement.valeur === "string" ? messageElement.valeur : "";
  return `${message ? `${message}\n\n` : ""}${guest.name}, vous êtes convié à ${title}${date ? ` le ${date}` : ""}${time ? ` à ${time}` : ""}${venue ? `, à ${venue}` : ""}.`;
}

async function updateGuestSendStatus(guestId) {
  const result = await checkoutClient().from("invites_liste")
    .update({ statut_envoi: "envoye" })
    .eq("id", guestId)
    .eq("evenement_id", activeCreatedEventId)
    .select("id,statut_envoi")
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new Error("Le statut de cet invité n’a pas pu être mis à jour.");
  guests = guests.map((guest) => String(guest.id) === String(guestId)
    ? { ...guest, statut_envoi: "envoye" }
    : guest);
}

async function shareGuestInvitation(guestId, channel) {
  const guest = guests.find((item) => String(item.id) === String(guestId));
  const file = invitationPdfFiles.get(String(guestId));
  if (!guest || !file) throw new Error("Générez d’abord le PDF de cet invité.");
  if (channel === "whatsapp" && !guest.phone) throw new Error("Ajoutez un numéro WhatsApp à cet invité.");
  if (channel === "email" && !guest.email) throw new Error("Ajoutez une adresse e-mail à cet invité.");
  if (channel === "whatsapp" && !guest.phone.replace(/\D/g, "")) {
    throw new Error("Le numéro WhatsApp ne contient aucun chiffre.");
  }
  const title = `Invitation - ${eventDraft.title || selectedEventType}`;
  const text = invitationShareText(guest);
  let canShareFile = false;
  try {
    canShareFile = typeof File === "function" && Boolean(navigator.share && navigator.canShare)
      && navigator.canShare({ files: [file] });
  } catch (error) {
    console.warn("Le partage natif du PDF n’est pas pris en charge.", error);
  }
  if (canShareFile) {
    let shared = false;
    try {
      await navigator.share({ files: [file], title, text });
      shared = true;
    } catch (error) {
      if (error && error.name === "AbortError") throw error;
      console.warn("Le partage natif a échoué; ouverture du plan B.", error);
    }
    if (shared) {
      try {
        await updateGuestSendStatus(guest.id);
        guestSendPendingConfirmation.delete(String(guest.id));
        renderSendInvitations();
        toast("Invitation partagée et statut mis à jour.");
      } catch (error) {
        guestSendPendingConfirmation.add(String(guest.id));
        renderSendInvitations();
        throw new Error(`Invitation partagée, mais statut non enregistré : ${error.message}`);
      }
      return;
    }
  }

  downloadBlob(file, invitationFilename(guest));
  const destination = channel === "whatsapp"
    ? `https://wa.me/${guest.phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`
    : `mailto:${encodeURIComponent(guest.email)}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
  const link = document.createElement("a");
  link.href = destination;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  guestSendPendingConfirmation.add(String(guest.id));
  renderSendInvitations();
  toast("PDF téléchargé. Confirmez l’envoi après l’avoir partagé.");
}

function normalizeInvitationGuest(row) {
  return {
    id: row.id,
    name: row.nom,
    phone: row.whatsapp || "",
    email: row.email || "",
    places: Math.max(1, Number(row.places) || 1),
    statut_envoi: row.statut_envoi
  };
}

async function loadGuestListForActiveEvent() {
  const eventId = activeCreatedEventId;
  const requestId = ++guestListLoadSequence;
  guestListLoadState = "loading";
  guestListLoadError = "";
  guestListEventId = eventId;
  invitationPdfFiles.clear();
  try {
    if (typeof eventId !== "string" || !eventId) {
      throw new Error("Enregistrez d’abord l’événement pour gérer sa liste d’invités.");
    }
    const result = await checkoutClient().from("invites_liste")
      .select("id,evenement_id,nom,whatsapp,email,places,statut_envoi,created_at")
      .eq("evenement_id", eventId)
      .order("created_at", { ascending: true });
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw new Error("Réponse invalide lors du chargement des invités.");
    if (requestId !== guestListLoadSequence) return;
    guests = result.data.map(normalizeInvitationGuest);
    guestListEventId = eventId;
    guestListLoadState = "loaded";
  } catch (error) {
    if (requestId !== guestListLoadSequence) return;
    guestListLoadState = "error";
    guestListLoadError = error.message || "Impossible de charger la liste des invités.";
    console.error("Chargement de la liste des invités impossible.", error);
  }
  const currentScreen = new URLSearchParams(location.search).get("screen");
  if (currentScreen === "guest-list") renderGuestList();
}

function renderGuestList() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  const statusText = guestListLoadState === "loading" || guestListLoadState === "idle"
    ? '<p class="guest-empty" role="status">Chargement de la liste…</p>'
    : guestListLoadState === "error"
      ? `<div class="guest-empty" role="alert">${escapeHTML(guestListLoadError)}<button type="button" class="guest-retry" data-retry-guests>Réessayer</button></div>`
      : "";
  const rows = guests.length
    ? `<div class="guest-rows">${guests.map((guest) => {
        const initials = guest.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
        const contacts = [guest.phone ? `WhatsApp ${guest.phone}` : "", guest.email].filter(Boolean).join(" · ");
        const sent = guest.statut_envoi === "envoye";
        return `<div class="guest-row">
          <span class="guest-avatar" aria-hidden="true">${escapeHTML(initials)}</span>
          <span class="guest-info"><strong>${escapeHTML(guest.name)} · ${guest.places} place${guest.places === 1 ? "" : "s"}</strong><small>${escapeHTML(contacts)}</small></span>
          <span class="guest-status ${sent ? "sent" : ""}">${sent ? "Envoyé" : "Non envoyé"}</span>
          <button class="guest-remove" type="button" data-remove-guest="${escapeHTML(guest.id)}" aria-label="Retirer ${escapeHTML(guest.name)}">×</button>
        </div>`;
      }).join("")}</div>`
    : guestListLoadState === "loaded" ? '<div class="guest-empty">Aucun invité pour le moment.</div>' : "";
  screenView.innerHTML = `<section class="guest-page">
      <div class="guest-toolbar"><button class="create-back" type="button" data-guests-back aria-label="Retour">‹</button><h1>Liste des invités</h1></div>
      <div class="guest-actions">
        <button class="guest-add" type="button" data-add-guest>Ajouter manuellement</button>
        <button class="guest-add guest-import" type="button" data-import-contacts>Importer les contacts</button>
      </div>
      ${guestFormOpen ? `<form class="guest-form" id="guest-form">
        <label>Nom complet<input name="guestName" type="text" autocomplete="name" placeholder="Nom de l’invité" required></label>
        <label>WhatsApp (facultatif)<input name="guestPhone" type="tel" autocomplete="tel" placeholder="+243..."></label>
        <label>E-mail (facultatif)<input name="guestEmail" type="email" autocomplete="email" placeholder="nom@exemple.com"></label>
        <label>Nombre de places<input name="guestPlaces" type="number" min="1" step="1" value="1" required></label>
        <p class="guest-form-hint">Indiquez un numéro WhatsApp ou une adresse e-mail au minimum.</p>
        <div class="guest-form-actions"><button type="button" data-cancel-guest>Annuler</button><button type="submit">Ajouter</button></div>
      </form>` : ""}
      ${statusText}
      <p class="guest-count">${guests.length} invité${guests.length === 1 ? "" : "s"}</p>
      ${rows}
      <button class="guest-send" type="button" data-send-invites ${!guests.length || guestListLoadState !== "loaded" ? "disabled" : ""}>Générer et envoyer les PDF</button>
    </section>`;
  if (guestListLoadState === "idle" || guestListEventId !== activeCreatedEventId) loadGuestListForActiveEvent();
}

function renderSendInvitations() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  const generated = invitationPdfFiles.size;
  const progressText = invitationPdfProgress.error
    ? `<p class="pdf-generation-error" role="alert">${escapeHTML(invitationPdfProgress.error)}</p>`
    : invitationPdfGenerationInProgress
      ? '<p class="pdf-generation-status" role="status" data-pdf-progress-label></p>'
      : `<p class="pdf-generation-status" role="status">${generated ? `${generated} / ${guests.length} PDF prêts.` : "Générez les invitations personnalisées avant de les partager."}</p>`;
  const rows = guests.map((guest) => {
    const id = escapeHTML(guest.id);
    const hasFile = invitationPdfFiles.has(String(guest.id));
    const pending = guestSendPendingConfirmation.has(String(guest.id));
    const sent = guest.statut_envoi === "envoye";
    const contact = [guest.phone ? `WhatsApp ${guest.phone}` : "", guest.email].filter(Boolean).join(" · ");
    return `<article class="send-guest-row">
      <div class="send-guest-copy"><strong>${escapeHTML(guest.name)}</strong><small>${escapeHTML(contact || "Aucun moyen de contact")} · ${guest.places} place${guest.places === 1 ? "" : "s"}</small></div>
      <span class="guest-status ${sent ? "sent" : ""}">${sent ? "Envoyé" : "Non envoyé"}</span>
      <div class="send-guest-actions">
        ${guest.phone ? `<button type="button" data-share-guest="whatsapp" data-guest-id="${id}" ${!hasFile ? "disabled" : ""}>WhatsApp</button>` : ""}
        ${guest.email ? `<button type="button" data-share-guest="email" data-guest-id="${id}" ${!hasFile ? "disabled" : ""}>E-mail</button>` : ""}
        ${pending && !sent ? `<button type="button" class="send-guest-confirm" data-confirm-guest-sent="${id}">Marquer envoyé</button>` : ""}
      </div>
    </article>`;
  }).join("");
  screenView.innerHTML = `<section class="send-page">
      <div class="send-toolbar"><button class="create-back" type="button" data-send-back aria-label="Retour" ${invitationPdfGenerationInProgress ? "disabled" : ""}>‹</button><h1>PDF et partage</h1></div>
      <div class="send-intro">
        <div class="send-check" aria-hidden="true">✉</div>
        <h2>Une invitation par invité</h2>
        <p>${guests.length} invité${guests.length === 1 ? "" : "s"} · ${guests.reduce((total, guest) => total + guest.places, 0)} places</p>
      </div>
      <button class="send-action" type="button" data-generate-invite-pdfs ${invitationPdfGenerationInProgress || !guests.length ? "disabled" : ""}>${generated ? "Régénérer les PDF" : "Générer les PDF"}</button>
      <progress class="pdf-generation-progress" data-pdf-progress value="${invitationPdfProgress.current}" max="${invitationPdfProgress.total || guests.length}" aria-label="Progression de génération des PDF" aria-valuenow="${invitationPdfProgress.current}"></progress>
      ${progressText}
      <div class="send-guest-list">${rows || '<p class="guest-empty">Aucun invité à envoyer.</p>'}</div>
    </section>`;
}

function formatScanTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "[HEURE]" : date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function isCurrentScannerRoute(eventId) {
  const params = new URLSearchParams(location.search);
  return params.get("screen") === "ticket-scanner" && params.get("id") === eventId;
}

function renderStaffEvent(eventId) {
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  screenView.innerHTML = `<section class="scan-event-page"><div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Accueil de l’événement</h1></div><p class="scan-access-message" role="status">Chargement des données de scan…</p></section>`;
  stopScanRealtime();
  if (!eventId) {
    screenView.querySelector(".scan-event-page").innerHTML += '<p class="scan-access-error" role="alert">Événement introuvable.</p>';
    return;
  }
  loadStaffEventDashboard(eventId).catch((error) => {
    const page = screenView.querySelector(".scan-event-page");
    if (page) page.innerHTML = `<div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Accueil de l’événement</h1></div><p class="scan-access-error" role="alert">${escapeHTML(error.message || "Impossible de charger l’événement.")}</p>`;
  });
}

async function loadStaffEventDashboard(eventId) {
  const client = checkoutClient();
  const sessionResult = await client.auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  if (!sessionResult.data.session) {
    const page = screenView.querySelector(".scan-event-page");
    if (page) page.innerHTML = `<div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Accueil de l’événement</h1></div><div class="scan-access-state"><h2>Connexion requise</h2><p>Connectez-vous avec votre compte Tiketi pour ouvrir l’espace de scan.</p><button class="scan-access-primary" type="button" data-scan-login>Se connecter</button></div>`;
    return;
  }
  const dashboardResult = await client.rpc("get_event_scan_dashboard", { p_event_id: eventId });
  if (dashboardResult.error) throw dashboardResult.error;
  const dashboard = dashboardResult.data;
  if (!dashboard || typeof dashboard !== "object") throw new Error("Le serveur n’a pas retourné les données de l’événement.");
  const params = new URLSearchParams(location.search);
  if (params.get("screen") !== "staff-event" || params.get("id") !== eventId) return;

  scannerState.eventId = eventId;
  scannerState.eventTitle = dashboard.event_title || "[ÉVÉNEMENT]";
  const validated = Math.max(0, Number(dashboard.validated_count) || 0);
  const capacity = Math.max(0, Number(dashboard.capacity) || 0);
  const ticketCount = Math.max(0, Number(dashboard.ticket_count) || 0);
  const progress = capacity ? Math.min(100, Math.round((validated / capacity) * 100)) : 0;
  const recentScans = Array.isArray(dashboard.recent_scans) ? dashboard.recent_scans : [];
  const recentMarkup = recentScans.length ? recentScans.map((scan) => {
    const label = scan.result === "valid" ? "Billet validé" : scan.result === "already_used" ? "Déjà validé" : "Refusé";
    return `<article class="scan-history-row ${escapeHTML(scan.result)}">
        <span class="scan-history-dot" aria-hidden="true"></span>
        <span class="scan-history-copy"><strong>${label}</strong><small>${escapeHTML(scan.scanner_name || "Membre de l’équipe")} · ${escapeHTML(formatScanTime(scan.scanned_at))}</small></span>
      </article>`;
  }).join("") : '<p class="scan-access-muted">Aucun scan pour le moment.</p>';
  const page = screenView.querySelector(".scan-event-page");
  if (!page) return;
  page.innerHTML = `<div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Accueil de l’événement</h1></div>
    <section class="scan-event-summary">
      <p class="scan-event-eyebrow">ÉVÉNEMENT</p><h2>${escapeHTML(dashboard.event_title || "[ÉVÉNEMENT]")}</h2>
      <p class="scan-validation-count">${validated} <span>/ ${capacity} billets validés</span></p>
      <div class="scan-progress" role="progressbar" aria-label="Progression des billets validés" aria-valuemin="0" aria-valuemax="${capacity}" aria-valuenow="${Math.min(validated, capacity)}"><span style="width:${progress}%"></span></div>
      <p class="scan-event-sold">${ticketCount} billets vendus</p>
      <button class="scan-access-primary" type="button" data-launch-ticket-scanner="${escapeHTML(eventId)}">Scanner un billet</button>
    </section>
    <section class="scan-team-section scan-recent-scans">
      <div class="scan-team-heading"><h3>Derniers scans</h3><button class="scan-history-link" type="button" data-open-scan-history="${escapeHTML(eventId)}">Tout voir</button></div>
      ${recentMarkup}
    </section>`;

  const channel = client.channel(`scan-dashboard:${eventId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "scan_logs", filter: `event_id=eq.${eventId}` }, () => renderStaffEvent(eventId))
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") toast("Le suivi des scans en temps réel est interrompu. Revenez sur cet écran pour actualiser.");
    });
  scanRealtimeSubscription = channel;
}

function renderScanHistory(eventId) {
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  screenView.innerHTML = `<section class="scan-history-page"><div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Historique des scans</h1></div><p class="scan-access-message" role="status">Chargement de l’historique…</p></section>`;
  stopScanRealtime();
  if (!eventId) {
    screenView.querySelector(".scan-history-page").innerHTML += '<p class="scan-access-error" role="alert">Événement introuvable.</p>';
    return;
  }
  loadScanHistory(eventId).catch((error) => {
    const page = screenView.querySelector(".scan-history-page");
    if (page) page.innerHTML = `<div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Historique des scans</h1></div><p class="scan-access-error" role="alert">${escapeHTML(error.message || "Impossible de charger l’historique.")}</p>`;
  });
}

async function loadScanHistory(eventId) {
  const client = checkoutClient();
  const sessionResult = await client.auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  if (!sessionResult.data.session) throw new Error("Connexion requise pour consulter l’historique.");
  const activeFilter = scannerState.historyFilter;
  let query = client.from("scan_logs").select("id,result,reason,scanned_at,scanner_user_id").eq("event_id", eventId).order("scanned_at", { ascending: false }).limit(100);
  if (activeFilter !== "all") query = query.eq("result", activeFilter);
  const logsResult = await query;
  if (logsResult.error) throw logsResult.error;
  const logs = logsResult.data || [];
  const userIds = [...new Set(logs.map((log) => log.scanner_user_id))];
  let namesByUserId = {};
  if (userIds.length) {
    const profilesResult = await client.from("profiles").select("user_id,display_name").in("user_id", userIds);
    if (profilesResult.error) throw profilesResult.error;
    namesByUserId = Object.fromEntries((profilesResult.data || []).map((profile) => [profile.user_id, profile.display_name]));
  }
  const params = new URLSearchParams(location.search);
  if (params.get("screen") !== "scan-history" || params.get("id") !== eventId || scannerState.historyFilter !== activeFilter) return;
  const filters = [
    ["all", "Tous"],
    ["valid", "Valides"],
    ["already_used", "Déjà validés"],
    ["refused", "Refusés"]
  ];
  const rows = logs.length ? logs.map((log) => {
    const labels = { valid: "Valide", already_used: "Déjà validé", refused: log.reason === "wrong_event" ? "Billet d’un autre événement" : "Billet inconnu" };
    return `<article class="scan-history-row ${escapeHTML(log.result)}">
        <span class="scan-history-dot" aria-hidden="true"></span>
        <span class="scan-history-copy"><strong>${labels[log.result] || "Résultat inconnu"}</strong><small>${escapeHTML(formatScanTime(log.scanned_at))} · ${escapeHTML(namesByUserId[log.scanner_user_id] || "Membre de l’équipe")}</small></span>
      </article>`;
  }).join("") : '<p class="scan-access-muted">Aucun résultat dans cette catégorie.</p>';
  const page = screenView.querySelector(".scan-history-page");
  if (!page) return;
  page.innerHTML = `<div class="scan-access-toolbar"><button class="create-back" type="button" data-staff-event-back aria-label="Retour">‹</button><h1>Historique des scans</h1></div>
    <div class="scan-history-filters" role="group" aria-label="Filtrer l’historique">${filters.map(([key, label]) => `<button type="button" data-history-filter="${key}" aria-pressed="${scannerState.historyFilter === key}">${label}</button>`).join("")}</div>
    <div class="scan-history-list">${rows}</div>`;
  const channel = client.channel(`scan-history:${eventId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "scan_logs", filter: `event_id=eq.${eventId}` }, () => renderScanHistory(eventId))
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") toast("Le suivi des scans en temps réel est interrompu. Revenez sur cet écran pour actualiser.");
    });
  scanRealtimeSubscription = channel;
}

function renderTicketScannerPage(eventId) {
  document.body.classList.add("in-screen", "qr-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
  screenView.innerHTML = `<section class="qr-scanner ticket-scanner">
      <div class="qr-toolbar">
        <button type="button" data-staff-event-back aria-label="Retour à l’événement">‹</button>
        <h1>Scanner un billet</h1>
        <button type="button" class="scan-flashlight" data-toggle-flashlight aria-label="Flash indisponible sur cet appareil" aria-pressed="false" title="Flash indisponible sur cet appareil" disabled>
          <img class="scan-flashlight-icon" src="assets/icons/flashlight_6218593.png" alt="" aria-hidden="true">
        </button>
      </div>
      <p class="scan-current-event">${escapeHTML(scannerState.eventTitle || "[ÉVÉNEMENT]")}</p>
      <div class="qr-camera">
        <div class="qr-frame scan-camera-frame">
          <video id="scanner-video" playsinline muted></video>
          <div id="html5-camera-region" hidden></div>
          <span class="qr-corner tl"></span><span class="qr-corner tr"></span><span class="qr-corner bl"></span><span class="qr-corner br"></span>
          <span class="qr-scan-line" aria-hidden="true"></span>
        </div>
      </div>
      <p class="scan-camera-status" id="scanner-status" role="status">Connexion au scanner…</p>
      <p class="scan-camera-help">Placez le QR dans le cadre. Si la lecture échoue, entrez le code imprimé sur le billet.</p>
      <button class="scan-access-secondary scanner-login-button" type="button" data-scan-login hidden>Se connecter</button>
      <div class="scan-camera-actions">
        <button class="scan-access-secondary" type="button" data-toggle-manual aria-expanded="false" aria-controls="manual-ticket-code-form">Entrer le code du billet</button>
        <button class="scan-access-secondary" type="button" data-restart-camera hidden>Réessayer la caméra</button>
      </div>
      <form class="scan-manual-form" id="manual-ticket-code-form" hidden>
        <label for="manual-ticket-code">Code du billet</label>
        <input id="manual-ticket-code" name="ticketCode" type="text" autocomplete="off" maxlength="128" required>
        <button class="scan-access-primary" type="submit">Vérifier le billet</button>
      </form>
    </section>`;
}

async function renderTicketScanner(eventId) {
  if (!eventId) {
    navigateTo("scan-access");
    return;
  }
  if (!scannerState.result) scannerState.processing = false;
  renderTicketScannerPage(eventId);
  if (!navigator.onLine) {
    setScannerStatus("Connexion Internet obligatoire. Le scan est bloqué hors ligne.", true);
    return;
  }
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    if (!sessionResult.data.session) {
      setScannerStatus("Connexion requise pour ouvrir le scanner.", false);
      const loginButton = $(".scanner-login-button");
      if (loginButton) loginButton.hidden = false;
      return;
    }
    if (scannerState.eventId !== eventId || !scannerState.sessionId) {
      const session = await client.rpc("start_event_scan_session", { p_event_id: eventId });
      if (session.error) throw session.error;
      scannerState.eventId = eventId;
      scannerState.sessionId = session.data;
      startScannerHeartbeat();
    }
    if (!isCurrentScannerRoute(eventId)) {
      if (scannerState.eventId === eventId) await endScannerSession();
      return;
    }
    await startScannerCamera();
  } catch (error) {
    await stopScannerCamera();
    const message = error.code === "42501"
      ? "Accès refusé : seuls l’organisateur et les membres acceptés peuvent scanner cet événement."
      : error.message || "Impossible de démarrer le scanner.";
    const canRetry = error.code !== "42501" && error.code !== "SUPABASE_CONFIG_MISSING";
    setScannerStatus(message, canRetry);
  }
}

function setScannerStatus(message, showRetry) {
  const status = $("#scanner-status");
  if (status) {
    status.textContent = message;
    status.classList.toggle("error", Boolean(showRetry));
  }
  const retry = $("[data-restart-camera]");
  if (retry) retry.hidden = !showRetry || !navigator.onLine;
  const manualSubmit = $("#manual-ticket-code-form [type=submit]");
  if (manualSubmit) manualSubmit.disabled = !navigator.onLine;
}

function startScannerHeartbeat() {
  clearInterval(scannerState.heartbeatTimer);
  scannerState.heartbeatTimer = setInterval(async () => {
    if (!scannerState.sessionId || !navigator.onLine) return;
    try {
      const result = await checkoutClient().rpc("heartbeat_event_scan_session", { p_session_id: scannerState.sessionId });
      if (result.error) throw result.error;
    } catch (error) {
      await stopScannerCamera();
      setScannerStatus(error.code === "42501"
        ? "Accès retiré ou session de scan expirée. Revenez à l’accueil de l’événement."
        : error.message || "La session de scan n’est plus valide.", error.code !== "42501");
    }
  }, 20000);
}

async function loadHtml5QrCode() {
  if (window.Html5Qrcode) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
    script.async = true;
    script.onload = () => window.Html5Qrcode ? resolve() : reject(new Error("La bibliothèque de scan QR ne s’est pas chargée."));
    script.onerror = () => reject(new Error("Impossible de charger le scanner QR de secours. Vérifiez la connexion Internet."));
    document.head.append(script);
  });
}

async function startScannerCamera() {
  if (!navigator.onLine) {
    setScannerStatus("Connexion Internet obligatoire. Le scan est bloqué hors ligne.", true);
    return;
  }
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("La caméra nécessite une connexion sécurisée (HTTPS) et un navigateur compatible.");
  }
  await stopScannerCamera();
  if (!isCurrentScannerRoute(scannerState.eventId)) return;
  const video = $("#scanner-video");
  const fallbackRegion = $("#html5-camera-region");
  const frame = $(".scan-camera-frame");
  if (!video || !fallbackRegion || !frame) return;

  let useNativeDetector = false;
  if (window.BarcodeDetector && typeof window.BarcodeDetector.getSupportedFormats === "function") {
    try {
      useNativeDetector = (await window.BarcodeDetector.getSupportedFormats()).includes("qr_code");
    } catch (error) {
      console.warn("Détection QR native indisponible; activation du scanner de secours.", error);
    }
  }
  if (!isCurrentScannerRoute(scannerState.eventId)) return;
  if (useNativeDetector) {
    scannerState.mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    if (!isCurrentScannerRoute(scannerState.eventId)) {
      await stopScannerCamera();
      return;
    }
    video.hidden = false;
    video.srcObject = scannerState.mediaStream;
    await video.play();
    if (!isCurrentScannerRoute(scannerState.eventId)) {
      await stopScannerCamera();
      return;
    }
    scannerState.detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    const track = scannerState.mediaStream.getVideoTracks()[0];
    configureScannerFlashlight(track);
    setScannerStatus("Cadrez le code QR du billet.", false);
    scanWithBarcodeDetector();
    return;
  }

  await loadHtml5QrCode();
  if (!isCurrentScannerRoute(scannerState.eventId)) return;
  video.hidden = true;
  fallbackRegion.hidden = false;
  scannerState.html5Scanner = new window.Html5Qrcode("html5-camera-region");
  await scannerState.html5Scanner.start(
    { facingMode: "environment" },
    { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1 },
    (decodedText) => handleScannedTicketCode(decodedText),
    () => {}
  );
  scannerState.html5Started = true;
  if (!isCurrentScannerRoute(scannerState.eventId)) {
    await stopScannerCamera();
    return;
  }
  const fallbackVideo = fallbackRegion.querySelector("video");
  const fallbackTrack = fallbackVideo && fallbackVideo.srcObject && fallbackVideo.srcObject.getVideoTracks()[0];
  configureScannerFlashlight(fallbackTrack);
  setScannerStatus("Cadrez le code QR du billet.", false);
}

function configureScannerFlashlight(track) {
  const button = $("[data-toggle-flashlight]");
  if (!button) return;
  let available = false;
  if (track && typeof track.getCapabilities === "function") {
    try {
      const capabilities = track.getCapabilities();
      available = Boolean(capabilities && capabilities.torch);
    } catch (error) {
      console.warn("Disponibilité du flash impossible à détecter.", error);
    }
  }
  scannerState.flashlightOn = false;
  button.disabled = !available;
  button.setAttribute("aria-pressed", "false");
  const label = available ? "Activer le flash du téléphone" : "Flash indisponible sur cet appareil";
  button.setAttribute("aria-label", label);
  button.title = label;
}

function scanWithBarcodeDetector() {
  const video = $("#scanner-video");
  if (!video || !scannerState.detector || scannerState.processing) return;
  const detect = async () => {
    const detector = scannerState.detector;
    if (!video.isConnected || !detector || scannerState.processing || !navigator.onLine) return;
    if (video.readyState >= 2) {
      try {
        const codes = await detector.detect(video);
        if (scannerState.detector !== detector || scannerState.processing || !video.isConnected) return;
        const value = codes.find((code) => code.rawValue)?.rawValue;
        if (value) {
          await handleScannedTicketCode(value);
          return;
        }
      } catch (error) {
        await stopScannerCamera();
        setScannerStatus(error.message || "La lecture du code QR a échoué.", true);
        return;
      }
    }
    scannerState.scanLoopTimer = setTimeout(detect, 100);
  };
  scannerState.scanLoopTimer = setTimeout(detect, 0);
}

async function stopScannerCamera() {
  clearTimeout(scannerState.scanLoopTimer);
  scannerState.scanLoopTimer = null;
  scannerState.detector = null;
  if (scannerState.mediaStream) {
    scannerState.mediaStream.getTracks().forEach((track) => track.stop());
    scannerState.mediaStream = null;
  }
  if (scannerState.html5Scanner) {
    const reader = scannerState.html5Scanner;
    scannerState.html5Scanner = null;
    if (scannerState.html5Started) {
      scannerState.html5Started = false;
      try {
        await reader.stop();
      } catch (error) {
        console.error("Arrêt de la caméra du scanner QR impossible.", error);
      }
    }
    try {
      await reader.clear();
    } catch (error) {
      console.error("Nettoyage du scanner QR impossible.", error);
    }
  }
  scannerState.flashlightOn = false;
  configureScannerFlashlight(null);
}

async function handleScannedTicketCode(code) {
  if (scannerState.processing) return;
  if (!navigator.onLine) {
    await stopScannerCamera();
    setScannerStatus("Connexion Internet obligatoire. Aucun scan hors ligne n’est accepté.", true);
    return;
  }
  scannerState.processing = true;
  await stopScannerCamera();
  try {
    const client = checkoutClient();
    const heartbeat = await client.rpc("heartbeat_event_scan_session", { p_session_id: scannerState.sessionId });
    if (heartbeat.error) throw heartbeat.error;
    const validation = await client.rpc("validate_ticket", { p_code: code, p_event_id: scannerState.eventId });
    if (validation.error) throw validation.error;
    if (!isCurrentScannerRoute(scannerState.eventId)) return;
    scannerState.result = validation.data;
    navigateTo("scan-result", scannerState.eventId);
  } catch (error) {
    scannerState.processing = false;
    const message = !navigator.onLine
      ? "Connexion Internet interrompue. Le billet n’a pas été vérifié."
      : error.message || "Impossible de vérifier le billet.";
    setScannerStatus(message, true);
  }
}

async function toggleScannerFlashlight(button) {
  const nativeVideo = $("#scanner-video");
  const video = nativeVideo && nativeVideo.srcObject ? nativeVideo : $("#html5-camera-region video");
  const track = video && video.srcObject && video.srcObject.getVideoTracks()[0];
  if (!track || !track.getCapabilities || !track.getCapabilities().torch) {
    toast("La lampe torche n’est pas disponible sur cet appareil.");
    return;
  }
  const nextState = !scannerState.flashlightOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: nextState }] });
    scannerState.flashlightOn = nextState;
    button.setAttribute("aria-pressed", String(nextState));
    const label = nextState ? "Éteindre le flash du téléphone" : "Activer le flash du téléphone";
    button.setAttribute("aria-label", label);
    button.title = label;
  } catch (error) {
    toast(error.message || "Impossible de modifier la lampe torche.");
  }
}

function renderScanResult() {
  const result = scannerState.result;
  if (!result || !scannerState.eventId) {
    if (scannerState.eventId) navigateTo("staff-event", scannerState.eventId);
    else navigateTo("scan-access");
    return;
  }
  document.body.classList.add("in-screen", "qr-screen", "scan-result-screen");
  screenView.hidden = false;
  const resultType = ["valid", "already_used", "refused"].includes(result.result) ? result.result : "refused";
  const title = resultType === "valid" ? "Billet valide" : resultType === "already_used" ? "Déjà validé" : "Billet refusé";
  const detail = resultType === "valid"
    ? `<p><strong>Titulaire</strong>${escapeHTML(result.holder || "[TITULAIRE]")}</p><p><strong>Type</strong>${escapeHTML(result.category_name || "[TYPE DE BILLET]")}</p><p><strong>Événement</strong>${escapeHTML(result.event_title || "[ÉVÉNEMENT]")}</p>`
    : resultType === "already_used"
      ? `<p>Ce ticket a déjà été validé.</p><p><strong>Première validation</strong>${escapeHTML(formatScanTime(result.first_scanned_at))}</p><p><strong>Membre</strong>${escapeHTML(result.first_scanner_name || "[MEMBRE]")}</p>`
      : `<p>${result.reason === "wrong_event" ? "Ce billet appartient à un autre événement." : "Ce billet est inconnu ou invalide."}</p>`;
  screenView.innerHTML = `<section class="scan-result-view ${resultType}" aria-live="assertive">
      <div class="scan-result-content"><span class="scan-result-indicator" aria-hidden="true">${resultType === "valid" ? "✓" : resultType === "already_used" ? "!" : "×"}</span><h1>${title}</h1>${detail}</div>
      <button class="scan-result-next" type="button" data-next-scan>Suivant</button>
    </section>`;
}

async function endScannerSession() {
  const sessionId = scannerState.sessionId;
  scannerState.sessionId = null;
  const cameraStop = stopScannerCamera();
  clearInterval(scannerState.heartbeatTimer);
  scannerState.heartbeatTimer = null;
  scannerState.result = null;
  scannerState.processing = false;
  scannerState.flashlightOn = false;
  await cameraStop;
  if (sessionId && navigator.onLine && appSupabaseClientInstance) {
    try {
      const result = await appSupabaseClientInstance.rpc("end_event_scan_session", { p_session_id: sessionId });
      if (result.error) console.warn("La fermeture de la session de scan a échoué.", result.error);
    } catch (error) {
      console.warn("La fermeture de la session de scan a échoué.", error);
    }
  }
}

function handleScannerConnectivityChange() {
  const screen = new URLSearchParams(location.search).get("screen");
  if (screen !== "ticket-scanner") return;
  if (!navigator.onLine) {
    stopScannerCamera();
    setScannerStatus("Connexion Internet obligatoire. Le scan est bloqué hors ligne.", true);
    return;
  }
  if (scannerState.processing) return;
  renderTicketScanner(scannerState.eventId);
}

function renderScanAccessPage(content) {
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen");
  screenView.hidden = false;
  const params = new URLSearchParams(location.search);
  const isOrganizerScreen = params.get("screen") === "organizer-staff"
    || (params.get("screen") === "scan-access" && params.has("id"));
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === (isOrganizerScreen ? "organiser.html" : "compte.html")));
  screenView.innerHTML = `<section class="scan-access-page">
      <div class="scan-access-toolbar"><button class="create-back" type="button" data-scan-access-back aria-label="Retour">‹</button><h1>Accès au scan</h1></div>
      ${content}
    </section>`;
}

async function renderScanAccess() {
  renderScanAccessPage('<p class="scan-access-message" role="status">Vérification de votre accès…</p>');
  stopScanRealtime();
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    const user = sessionResult.data.session && sessionResult.data.session.user;
    if (!user) {
      renderScanAccessPage(`<div class="scan-access-state">
          <h2>Connexion requise</h2>
          <p>Connectez-vous avec votre compte Tiketi pour demander l’accès à l’équipe d’accueil.</p>
          <button class="scan-access-primary" type="button" data-scan-login>Se connecter</button>
        </div>`);
      return;
    }

    const requestedEventId = new URLSearchParams(location.search).get("id");
    if (requestedEventId) {
      const eventResult = await client.from("events").select("id,title,organizer_id").eq("id", requestedEventId).maybeSingle();
      if (eventResult.error) throw eventResult.error;
      if (eventResult.data && eventResult.data.organizer_id === user.id) {
        renderScanAccessPage(`<article class="scan-access-card">
            <span class="scan-access-status accepted">Accès organisateur</span>
            <h2>${escapeHTML(eventResult.data.title)}</h2>
            <p>Votre rôle d’organisateur vous autorise à gérer le contrôle d’accès de cet événement.</p>
            <button class="scan-access-primary" type="button" data-open-staff-event="${escapeHTML(eventResult.data.id)}">Ouvrir l’accueil de l’événement</button>
            <button class="scan-access-secondary" type="button" data-manage-scan="${escapeHTML(eventResult.data.id)}">Gérer l’équipe</button>
          </article>`);
        return;
      }
    }

    const [requestsResult, membersResult, attemptsResult] = await Promise.all([
      client.from("event_scan_requests").select("id,event_id,status,requested_at,reviewed_at,events(title)").eq("scanner_user_id", user.id).order("requested_at", { ascending: false }),
      client.from("event_scan_members").select("id,event_id,revoked_at,events(title)").eq("scanner_user_id", user.id).order("added_at", { ascending: false }),
      client.rpc("get_event_scan_attempts_remaining")
    ]);
    if (requestsResult.error) throw requestsResult.error;
    if (membersResult.error) throw membersResult.error;
    if (attemptsResult.error) throw attemptsResult.error;

    const requests = requestsResult.data || [];
    const members = membersResult.data || [];
    const activeMembers = members.filter((member) => !member.revoked_at);
    const pendingRequests = requests.filter((request) => request.status === "pending");
    const latestDecision = requests.find((request) => ["rejected", "cancelled"].includes(request.status));
    const attemptsRemaining = Math.max(0, Number(attemptsResult.data) || 0);
    const activeMarkup = activeMembers.map((member) => {
      const eventTitle = member.events && member.events.title || "[ÉVÉNEMENT]";
      return `<article class="scan-access-card">
          <span class="scan-access-status accepted">Accès accepté</span>
          <h3>${escapeHTML(eventTitle)}</h3>
          <p>Vous faites partie de l’équipe d’accueil de cet événement.</p>
          <button class="scan-access-primary" type="button" data-open-staff-event="${escapeHTML(member.event_id)}">Ouvrir l’accueil de l’événement</button>
        </article>`;
    }).join("");
    const pendingMarkup = pendingRequests.map((request) => `<article class="scan-access-card">
          <span class="scan-access-status pending">En attente</span>
          <h2>En attente de confirmation</h2>
          <p>Votre demande pour <strong>${escapeHTML(request.events && request.events.title || "[ÉVÉNEMENT]")}</strong> a été envoyée à l’organisateur.</p>
          <button class="scan-access-secondary" type="button" data-cancel-scan-request="${escapeHTML(request.id)}">Annuler la demande</button>
        </article>`).join("");
    const decisionMarkup = latestDecision && !activeMembers.some((member) => member.event_id === latestDecision.event_id)
        ? `<article class="scan-access-card">
            <span class="scan-access-status rejected">${latestDecision.status === "rejected" ? "Accès refusé" : "Demande annulée"}</span>
            <h2>${latestDecision.status === "rejected" ? "L’accès n’a pas été accordé" : "La demande a été annulée"}</h2>
            <p>${latestDecision.status === "rejected" ? "Vous pouvez contacter l’organisateur si vous pensez qu’il s’agit d’une erreur." : "Vous pourrez envoyer une nouvelle demande avec le code de l’événement."}</p>
          </article>`
        : "";
    const revokedMembers = members.filter((member) => member.revoked_at);
    const revokedMarkup = revokedMembers.map((member) => `<article class="scan-access-card">
        <span class="scan-access-status rejected">Accès retiré</span>
        <h2>Votre accès a été retiré</h2>
        <p>Vous ne pouvez plus scanner les billets de ${escapeHTML(member.events && member.events.title || "[ÉVÉNEMENT]")}.</p>
      </article>`).join("");
    const codeForm = `<form class="scan-access-form" id="scan-access-form">
        <label for="scan-access-code">Code de l’événement</label>
        <input id="scan-access-code" name="code" type="text" inputmode="text" autocomplete="off" maxlength="16" minlength="16" pattern="[0-9A-Fa-f]{16}" aria-describedby="scan-code-help" required>
        <p id="scan-code-help">${attemptsRemaining} essai${attemptsRemaining === 1 ? "" : "s"} restant${attemptsRemaining === 1 ? "" : "s"} — le code comporte 16 caractères.</p>
        <p class="scan-access-error" id="scan-access-error" role="alert" hidden></p>
        <button class="scan-access-primary" type="submit" ${attemptsRemaining === 0 ? "disabled" : ""}>Demander l’accès</button>
      </form>`;

    renderScanAccessPage(`${activeMarkup}${pendingMarkup}${decisionMarkup}${revokedMarkup}${codeForm}`);
    const channel = client.channel(`scan-access:${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "event_scan_requests", filter: `scanner_user_id=eq.${user.id}` }, () => renderScanAccess())
      .on("postgres_changes", { event: "*", schema: "public", table: "event_scan_members", filter: `scanner_user_id=eq.${user.id}` }, () => renderScanAccess())
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") toast("Le suivi temps réel est interrompu. Revenez sur cet écran pour actualiser.");
      });
    scanRealtimeSubscription = channel;
  } catch (error) {
    renderScanAccessPage(`<p class="scan-access-message scan-access-error" role="alert">${escapeHTML(error.message || "Impossible de vérifier l’accès au scan.")}</p>`);
  }
}

async function submitScanAccess(form) {
  const code = form.elements.namedItem("code").value.trim().toUpperCase();
  const errorElement = form.querySelector("#scan-access-error");
  const submitButton = form.querySelector('[type="submit"]');
  const attemptsElement = form.querySelector("#scan-code-help");
  errorElement.hidden = true;
  submitButton.disabled = true;
  try {
    const client = checkoutClient();
    const result = await client.rpc("request_event_scan_access", { p_code: code });
    if (result.error) {
      if (result.error.code === "53300") {
        attemptsElement.textContent = "0 essai restant — réessayez dans 15 minutes.";
        errorElement.textContent = "Trop de tentatives. Le code est temporairement bloqué.";
      } else {
        throw result.error;
      }
    } else {
      const request = Array.isArray(result.data) ? result.data[0] : result.data;
      const remaining = Math.max(0, Number(request && request.attempts_remaining) || 0);
      attemptsElement.textContent = `${remaining} essai${remaining === 1 ? "" : "s"} restant${remaining === 1 ? "" : "s"} — le code comporte 16 caractères.`;
      if (request && request.request_status === "invalid") {
        errorElement.textContent = "Ce code est incorrect. Vérifiez-le auprès de l’organisateur.";
      } else if (request && request.request_status === "expired") {
        errorElement.textContent = "Ce code a expiré. Demandez un nouveau code à l’organisateur.";
      } else {
        await renderScanAccess();
        toast(request && request.request_status === "approved" ? "Votre accès est déjà accepté." : "Demande envoyée à l’organisateur.");
        return;
      }
    }
    errorElement.hidden = false;
    submitButton.disabled = attemptsElement.textContent.startsWith("0 essai");
  } catch (error) {
    errorElement.textContent = error.message || "Impossible d’envoyer la demande d’accès.";
    errorElement.hidden = false;
    submitButton.disabled = false;
  }
}

async function renderOrganizerStaff(eventId) {
  renderScanAccessPage('<p class="scan-access-message" role="status">Chargement de l’équipe…</p>');
  stopScanRealtime();
  if (!eventId) {
    renderScanAccessPage('<p class="scan-access-message scan-access-error" role="alert">Événement introuvable.</p>');
    return;
  }
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    const user = sessionResult.data.session && sessionResult.data.session.user;
    if (!user) {
      renderScanAccessPage(`<div class="scan-access-state"><h2>Connexion requise</h2><p>Connectez-vous avec le compte organisateur pour gérer l’équipe.</p><button class="scan-access-primary" type="button" data-scan-login>Se connecter</button></div>`);
      return;
    }

    const [eventResult, requestsResult, membersResult] = await Promise.all([
      client.from("events").select("id,title,organizer_id").eq("id", eventId).maybeSingle(),
      client.from("event_scan_requests").select("id,scanner_user_id,status,requested_at").eq("event_id", eventId).eq("status", "pending").order("requested_at", { ascending: true }),
      client.from("event_scan_members").select("id,scanner_user_id,revoked_at,added_at").eq("event_id", eventId).is("revoked_at", null).order("added_at", { ascending: false })
    ]);
    if (eventResult.error) throw eventResult.error;
    if (requestsResult.error) throw requestsResult.error;
    if (membersResult.error) throw membersResult.error;
    if (!eventResult.data || eventResult.data.organizer_id !== user.id) {
      throw new Error("Cet événement n’existe pas ou vous n’êtes pas son organisateur.");
    }

    const requests = requestsResult.data || [];
    const members = membersResult.data || [];
    const listedMembers = members.filter((member) => member.scanner_user_id !== user.id);
    const userIds = [...new Set([...requests.map((row) => row.scanner_user_id), ...listedMembers.map((row) => row.scanner_user_id)])];
    let profileByUserId = {};
    if (userIds.length) {
      const profilesResult = await client.from("profiles").select("user_id,display_name").in("user_id", userIds);
      if (profilesResult.error) throw profilesResult.error;
      profileByUserId = Object.fromEntries((profilesResult.data || []).map((profile) => [profile.user_id, profile.display_name]));
    }
    const requestRows = requests.length ? requests.map((request) => `<article class="scan-team-row">
        <div><strong>${escapeHTML(profileByUserId[request.scanner_user_id] || "Membre de l’équipe")}</strong><small>Demande reçue ${escapeHTML(new Date(request.requested_at).toLocaleString("fr-FR"))}</small></div>
        <div class="scan-team-actions"><button type="button" data-review-scan-request="${escapeHTML(request.id)}" data-approve="true">Accepter</button><button type="button" data-review-scan-request="${escapeHTML(request.id)}" data-approve="false">Refuser</button></div>
      </article>`).join("") : '<p class="scan-access-muted">Aucune demande en attente.</p>';
    const memberRows = listedMembers.length ? listedMembers.map((member) => `<article class="scan-team-row">
        <div><strong>${escapeHTML(profileByUserId[member.scanner_user_id] || "Membre de l’équipe")}</strong><small>Membre accepté</small></div>
        <button class="scan-team-remove" type="button" data-revoke-scan-member="${escapeHTML(member.id)}">Retirer</button>
      </article>`).join("") : '<p class="scan-access-muted">Aucun membre accepté pour le moment.</p>';
    const displayedCode = generatedEventScanCodeId === eventId
      ? `<div class="scan-generated-code" role="status"><strong>Nouveau code d’accès</strong><code>${escapeHTML(generatedEventScanCode)}</code><p>Partagez-le uniquement avec les membres de l’équipe. Il expirera dans 7 jours.</p></div>`
      : "";

    renderScanAccessPage(`<h2 class="scan-event-title">${escapeHTML(eventResult.data.title)}</h2>
      <section class="scan-team-section"><div class="scan-team-heading"><h3>Demandes d’accès</h3><span>${requests.length}</span></div>${requestRows}</section>
      <section class="scan-team-section"><div class="scan-team-heading"><h3>Membres acceptés</h3><span>${listedMembers.length}</span></div>${memberRows}</section>
      <section class="scan-team-code"><h3>Code de l’événement</h3><p>Un nouveau code invalide immédiatement le précédent.</p><button class="scan-access-secondary" type="button" data-rotate-scan-code="${escapeHTML(eventId)}">Régénérer le code</button>${displayedCode}</section>`);
    const channel = client.channel(`organizer-scan:${eventId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "event_scan_requests", filter: `event_id=eq.${eventId}` }, () => renderOrganizerStaff(eventId))
      .on("postgres_changes", { event: "*", schema: "public", table: "event_scan_members", filter: `event_id=eq.${eventId}` }, () => renderOrganizerStaff(eventId))
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") toast("Le suivi temps réel est interrompu. Revenez sur cet écran pour actualiser.");
      });
    scanRealtimeSubscription = channel;
  } catch (error) {
    renderScanAccessPage(`<p class="scan-access-message scan-access-error" role="alert">${escapeHTML(error.message || "Impossible de charger l’équipe de scan.")}</p>`);
  }
}

async function loadOrganizerEventsForScan() {
  if (!window.TIKETI_CONFIG || !window.supabase) return;
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    const user = sessionResult.data.session && sessionResult.data.session.user;
    if (!user) throw new Error("Connectez-vous pour consulter vos événements.");
    const eventFields = "id,title,event_type,event_date,event_time,venue,description,ticket_currency,event_ticket_categories(id,name,price)";
    let eventsResult = await client.from("events")
      .select(`${eventFields},cover_image_path`)
      .eq("organizer_id", user.id)
      .order("event_date", { ascending: true });
    if (eventsResult.error && ["42703", "PGRST204"].includes(eventsResult.error.code)) {
      eventsResult = await client.from("events")
        .select(eventFields)
        .eq("organizer_id", user.id)
        .order("event_date", { ascending: true });
    }
    if (eventsResult.error) throw eventsResult.error;
    if (new URLSearchParams(location.search).get("screen") !== "my-events") return;
    const gradients = [
      "linear-gradient(160deg,#0251B0,#D1FF42 60%,#06284d)",
      "linear-gradient(160deg,#0ea5e9,#0251B0 60%,#071b36)",
      "linear-gradient(160deg,#f97316,#be185d 60%,#3b0a2a)"
    ];
    const events = (Array.isArray(eventsResult.data) ? eventsResult.data : []).map((row, index) => ({
      id: row.id,
      type: row.event_type,
      title: row.title,
      date: row.event_date,
      time: String(row.event_time || "").slice(0, 5),
      venue: row.venue,
      description: row.description || "",
      ticketCurrency: row.ticket_currency,
      ticketCategories: Array.isArray(row.event_ticket_categories) ? row.event_ticket_categories : [],
      coverImagePath: row.cover_image_path || null,
      image: mediaPublicUrl(row.cover_image_path),
      g: gradients[index % gradients.length]
    }));
    createdEvents.splice(0, createdEvents.length, ...events);
    renderMyEventsContent(createdEvents);

    screenView.querySelector(".scan-organizer-events")?.remove();
    if (!events.length) return;
    const section = document.createElement("section");
    section.className = "scan-organizer-events";
    section.innerHTML = `<h2>Équipe d’accueil et scan</h2>${events.map((event) => `<article class="scan-organizer-event"><div><strong>${escapeHTML(event.title)}</strong><small>${escapeHTML(event.date)}</small></div><div class="scan-organizer-actions"><button type="button" data-open-event-tracking="${escapeHTML(event.id)}">Suivi</button><button type="button" data-open-organizer-scan="${escapeHTML(event.id)}">Scanner</button><button type="button" data-manage-scan="${escapeHTML(event.id)}">Gérer l’équipe</button></div></article>`).join("")}`;
    screenView.querySelector(".my-events-page")?.append(section);
  } catch (error) {
    if (new URLSearchParams(location.search).get("screen") !== "my-events") return;
    renderMyEventsContent([], false, error.message || "Impossible de charger vos événements.");
    screenView.querySelector(".scan-organizer-events")?.remove();
  }
}

function renderTracking() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  screenView.innerHTML = `<section class="tracking-page">
      <div class="tracking-toolbar"><button class="create-back" type="button" data-tracking-back aria-label="Retour">‹</button><h1>Suivi des invitations</h1></div>
      <div class="tracking-summary"><p>Le suivi des invitations n'est pas disponible pour le moment.</p></div>
    </section>`;
}

function earningsMoney(amount, currency) {
  return amount === null || amount === undefined
    ? `[PLACEHOLDER] ${currency || "[DEVISE]"}`
    : serverMoney(amount, currency);
}

function formatPayoutDate(value) {
  if (!value) return "[PLACEHOLDER]";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "[PLACEHOLDER]" : date.toLocaleString("fr-FR");
}

function payoutStatusLabel(status) {
  return status === "received" ? "Fonds reçus"
    : status === "in_progress" ? "Virement lancé"
      : status === "planned" ? "En attente de versement"
        : "[STATUT]";
}

function payoutMethodLabel(method) {
  const methods = {
    mpesa: "M-Pesa",
    airtel: "Airtel Money",
    orange: "Orange Money",
    afrimoney: "Afrimoney",
    bank_transfer: "Virement bancaire"
  };
  return methods[String(method || "").toLowerCase()] || method || "[PLACEHOLDER]";
}

function renderEarningsTabs(eventId, activeTab) {
  const tabs = [
    ["overview", "Aperçu"],
    ["payouts", "Versements"],
    ["team", "Équipe"]
  ];
  return `<nav class="earnings-tabs" aria-label="Suivi de l’événement">${tabs.map(([key, label]) => `
    <button type="button" data-event-earnings-tab="${key}" data-event-id="${escapeHTML(eventId)}" aria-current="${key === activeTab ? "page" : "false"}">${label}</button>
  `).join("")}</nav>`;
}

function renderEarningsError(title, error, expectedScreen, expectedId) {
  const params = new URLSearchParams(location.search);
  if (expectedScreen && params.get("screen") !== expectedScreen) return;
  if (expectedId && params.get("id") !== expectedId) return;
  const page = screenView.querySelector(".earnings-page");
  if (!page) return;
  page.innerHTML = `<div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>${escapeHTML(title)}</h1></div><p class="scan-access-error earnings-error" role="alert">${escapeHTML(error.message || "Impossible de charger les données financières.")}</p>`;
}

function renderEventTracking(eventId) {
  stopEarningsRealtime();
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen", "scan-result-screen", "fullscreen-screen");
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  screenView.hidden = false;
  screenView.innerHTML = `<section class="earnings-page"><div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>Suivi de l’événement</h1></div><p class="scan-access-message" role="status">Chargement des revenus…</p></section>`;
  if (!eventId) {
    renderEarningsError("Suivi de l’événement", new Error("Événement introuvable."), "event-tracking");
    return;
  }
  loadEventTracking(eventId).catch((error) => renderEarningsError("Suivi de l’événement", error, "event-tracking", eventId));
}

async function loadEventTracking(eventId) {
  const client = checkoutClient();
  const sessionResult = await client.auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  if (!sessionResult.data.session) throw new Error("Connectez-vous avec le compte organisateur pour consulter les revenus.");

  const [earningsResult, payoutsResult] = await Promise.all([
    client.from("event_earnings").select("*").eq("event_id", eventId).maybeSingle(),
    client.from("payouts").select("id,status,net_amount,created_at").eq("event_id", eventId).order("created_at", { ascending: false }).limit(1)
  ]);
  if (earningsResult.error) throw earningsResult.error;
  if (payoutsResult.error) throw payoutsResult.error;
  const earnings = earningsResult.data;
  if (!earnings) throw new Error("Événement introuvable ou accès organisateur requis.");
  const params = new URLSearchParams(location.search);
  if (params.get("screen") !== "event-tracking" || params.get("id") !== eventId) return;

  const latestPayout = payoutsResult.data && payoutsResult.data[0];
  const ticketTypes = Array.isArray(earnings.ticket_types) ? earnings.ticket_types : [];
  const days = Array.isArray(earnings.daily_earnings) ? earnings.daily_earnings : [];
  const categoryRows = ticketTypes.length ? ticketTypes.map((type) => `<article class="earnings-ticket-row">
      <span><strong>${escapeHTML(type.category_name || "[TYPE DE BILLET]")}</strong><small>${escapeHTML(String(type.ticket_count || 0))} billets</small></span>
      <strong>${escapeHTML(earningsMoney(type.gross, earnings.currency))}</strong>
    </article>`).join("") : '<p class="earnings-muted">Aucun billet vendu pour le moment.</p>';
  const chartBars = days.map((day) => {
    const percent = Math.max(0, Math.min(100, Number(day.bar_percent) || 0));
    const date = formatPayoutDate(`${day.date}T12:00:00`);
    return `<div class="earnings-chart-day" aria-label="${escapeHTML(date)} : ${escapeHTML(earningsMoney(day.gross, earnings.currency))}, ${escapeHTML(String(day.ticket_count || 0))} billets">
      <span class="earnings-chart-track"><i style="height:${percent}%"></i></span><small>${escapeHTML(String(day.date || "").slice(5))}</small>
    </div>`;
  }).join("");
  const page = screenView.querySelector(".earnings-page");
  if (!page) return;
  page.innerHTML = `<div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>Suivi de l’événement</h1></div>
    ${renderEarningsTabs(eventId, "overview")}
    <section class="earnings-highlight">
      <p>Tu toucheras</p><strong>${escapeHTML(earningsMoney(earnings.net_amount, earnings.currency))}</strong>
      <span class="earnings-status">${escapeHTML(latestPayout ? payoutStatusLabel(latestPayout.status) : "En attente de versement")}</span>
    </section>
    <section class="earnings-stats" aria-label="Résumé des revenus">
      <article><span>Billets vendus</span><strong>${escapeHTML(String(earnings.ticket_count || 0))}</strong></article>
      <article><span>Brut</span><strong>${escapeHTML(earningsMoney(earnings.gross, earnings.currency))}</strong></article>
      <article><span>Commission (${earnings.commission_rate === null ? "[PLACEHOLDER]" : `${escapeHTML(String(Number(earnings.commission_rate) * 100))}%`})</span><strong>${escapeHTML(earningsMoney(earnings.commission_amount, earnings.currency))}</strong></article>
      <article><span>Frais de paiement</span><strong>${escapeHTML(earningsMoney(earnings.payment_fees, earnings.currency))}</strong></article>
    </section>
    <section class="earnings-card">
      <h2>Ventes des 7 derniers jours</h2>
      <div class="earnings-chart">${chartBars || '<p class="earnings-muted">Aucune vente récente.</p>'}</div>
    </section>
    <section class="earnings-card earnings-ticket-types"><h2>Billets par type</h2>${categoryRows}</section>`;
  subscribeEarningsRealtime(client, eventId, () => renderEventTracking(eventId));
}

function renderPayoutTimeline(status) {
  const steps = [
    ["planned", "Vendu"],
    ["in_progress", "Virement lancé"],
    ["received", "Fonds reçus"]
  ];
  const currentIndex = steps.findIndex(([key]) => key === status);
  return `<ol class="payout-timeline">${steps.map(([key, label], index) => `<li class="${index <= currentIndex ? "complete" : ""}" ${key === status ? 'aria-current="step"' : ""}><span aria-hidden="true"></span><small>${label}</small></li>`).join("")}</ol>`;
}

function renderEventPayouts(eventId) {
  stopEarningsRealtime();
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen", "scan-result-screen", "fullscreen-screen");
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  screenView.hidden = false;
  screenView.innerHTML = `<section class="earnings-page"><div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>Versements</h1></div><p class="scan-access-message" role="status">Chargement des versements…</p></section>`;
  if (!eventId) {
    renderEarningsError("Versements", new Error("Événement introuvable."), "payouts");
    return;
  }
  loadEventPayouts(eventId).catch((error) => renderEarningsError("Versements", error, "payouts", eventId));
}

async function loadEventPayouts(eventId) {
  const client = checkoutClient();
  const sessionResult = await client.auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  if (!sessionResult.data.session) throw new Error("Connectez-vous avec le compte organisateur pour consulter les versements.");

  const [earningsResult, payoutsResult] = await Promise.all([
    client.from("event_earnings").select("event_id,event_title,currency,net_amount").eq("event_id", eventId).maybeSingle(),
    client.from("payouts").select("id,event_id,gross,commission_amount,payment_fees,net_amount,status,method,phone,reference,paid_at,confirmed_by_organizer_at,created_at").eq("event_id", eventId).order("created_at", { ascending: false })
  ]);
  if (earningsResult.error) throw earningsResult.error;
  if (payoutsResult.error) throw payoutsResult.error;
  const earnings = earningsResult.data;
  if (!earnings) throw new Error("Événement introuvable ou accès organisateur requis.");
  const params = new URLSearchParams(location.search);
  if (params.get("screen") !== "payouts" || params.get("id") !== eventId) return;
  const payouts = payoutsResult.data || [];
  const waiting = payouts.filter((payout) => payout.status !== "received");
  const received = payouts.filter((payout) => payout.status === "received");
  const renderRows = (rows) => rows.length ? rows.map((payout) => `<button class="payout-row" type="button" data-open-payout="${escapeHTML(payout.id)}">
      <span class="payout-row-main"><strong>${escapeHTML(earningsMoney(payout.net_amount, earnings.currency))}</strong><small>${escapeHTML(payoutStatusLabel(payout.status))} · ${escapeHTML(formatPayoutDate(payout.paid_at || payout.created_at))}</small></span>
      <span class="payout-row-arrow" aria-hidden="true">›</span>
      ${renderPayoutTimeline(payout.status)}
    </button>`).join("") : '<p class="earnings-muted">Aucun versement dans cette catégorie.</p>';
  const page = screenView.querySelector(".earnings-page");
  if (!page) return;
  page.innerHTML = `<div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>Versements</h1></div>
    ${renderEarningsTabs(eventId, "payouts")}
    <section class="earnings-card payout-list-section"><h2>À toucher</h2>${renderRows(waiting)}</section>
    <section class="earnings-card payout-list-section"><h2>Déjà reçu</h2>${renderRows(received)}</section>
    ${payouts.length ? "" : `<p class="earnings-muted payout-empty-note">Les versements seront affichés ici dès qu’ils seront planifiés par l’administration. Estimation actuelle : ${escapeHTML(earningsMoney(earnings.net_amount, earnings.currency))}.</p>`}`;
  subscribeEarningsRealtime(client, eventId, () => renderEventPayouts(eventId));
}

function renderPayoutDetail(payoutId) {
  stopEarningsRealtime();
  payoutDetailState = null;
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen", "scan-result-screen", "fullscreen-screen");
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "organiser.html"));
  screenView.hidden = false;
  screenView.innerHTML = `<section class="earnings-page"><div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>Détail du versement</h1></div><p class="scan-access-message" role="status">Chargement du versement…</p></section>`;
  if (!payoutId) {
    renderEarningsError("Détail du versement", new Error("Versement introuvable."), "payout-detail");
    return;
  }
  loadPayoutDetail(payoutId).catch((error) => renderEarningsError("Détail du versement", error, "payout-detail", payoutId));
}

async function loadPayoutDetail(payoutId) {
  const client = checkoutClient();
  const sessionResult = await client.auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  if (!sessionResult.data.session) throw new Error("Connectez-vous avec le compte organisateur pour consulter ce versement.");

  const payoutResult = await client.from("payouts").select("*").eq("id", payoutId).maybeSingle();
  if (payoutResult.error) throw payoutResult.error;
  const payout = payoutResult.data;
  if (!payout) throw new Error("Versement introuvable ou accès organisateur requis.");
  const earningsResult = await client.from("event_earnings").select("event_id,event_title,currency").eq("event_id", payout.event_id).maybeSingle();
  if (earningsResult.error) throw earningsResult.error;
  const earnings = earningsResult.data;
  if (!earnings) throw new Error("Événement introuvable ou accès organisateur requis.");
  const params = new URLSearchParams(location.search);
  if (params.get("screen") !== "payout-detail" || params.get("id") !== payoutId) return;

  payoutDetailState = { payout, earnings };
  const page = screenView.querySelector(".earnings-page");
  if (!page) return;
  const isReceived = payout.status === "received";
  const canConfirm = payout.status === "in_progress" && Boolean(payout.reference);
  page.innerHTML = `<div class="earnings-toolbar"><button class="create-back" type="button" data-earnings-back aria-label="Retour">‹</button><h1>${isReceived ? "Versement reçu" : "Détail du versement"}</h1></div>
    ${renderEarningsTabs(payout.event_id, "payouts")}
    <section class="payout-detail-summary ${isReceived ? "received" : ""}">
      <span class="payout-status-pill">${escapeHTML(payoutStatusLabel(payout.status))}</span>
      <p>${isReceived ? "Montant net reçu" : "Montant net à recevoir"}</p>
      <strong>${escapeHTML(earningsMoney(payout.net_amount, earnings.currency))}</strong>
      ${isReceived ? '<p class="payout-received-note">Les fonds ont été confirmés par l’organisateur.</p>' : ""}
    </section>
    ${renderPayoutTimeline(payout.status)}
    <section class="earnings-card payout-detail-list">
      <h2>Détail du versement</h2>
      <p><span>Brut</span><strong>${escapeHTML(earningsMoney(payout.gross, earnings.currency))}</strong></p>
      <p><span>Commission</span><strong>${escapeHTML(earningsMoney(payout.commission_amount, earnings.currency))}</strong></p>
      <p><span>Frais de paiement</span><strong>${escapeHTML(earningsMoney(payout.payment_fees, earnings.currency))}</strong></p>
      <p class="payout-net-row"><span>${isReceived ? "Net versé" : "Net à verser"}</span><strong>${escapeHTML(earningsMoney(payout.net_amount, earnings.currency))}</strong></p>
    </section>
    <section class="earnings-card payout-detail-list">
      <h2>Informations du virement</h2>
      <p><span>Méthode</span><strong>${escapeHTML(payoutMethodLabel(payout.method))}</strong></p>
      <p><span>Numéro</span><strong>${escapeHTML(payout.phone || "[PLACEHOLDER]")}</strong></p>
      <p><span>Date du virement</span><strong>${escapeHTML(formatPayoutDate(payout.paid_at))}</strong></p>
      <p><span>Référence</span><strong>${escapeHTML(payout.reference || "[PLACEHOLDER]")}</strong></p>
      ${isReceived ? `<p><span>Réception confirmée</span><strong>${escapeHTML(formatPayoutDate(payout.confirmed_by_organizer_at))}</strong></p>` : ""}
    </section>
    ${canConfirm ? '<button class="scan-access-primary payout-confirm-button" type="button" data-confirm-payout-received>Confirmer la réception</button>' : ""}
    ${payout.status === "in_progress" && !payout.reference ? '<p class="earnings-muted">La référence du virement sera ajoutée par l’administration avant confirmation.</p>' : ""}
    <button class="scan-access-secondary payout-download-button" type="button" data-download-payout>Télécharger le relevé</button>`;
  subscribeEarningsRealtime(client, payout.event_id, () => renderPayoutDetail(payoutId));
}

function subscribeEarningsRealtime(client, eventId, onUpdate) {
  stopEarningsRealtime();
  const channel = client.channel(`event-earnings:${eventId}`)
    .on("broadcast", { event: "earnings-updated" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "payouts", filter: `event_id=eq.${eventId}` }, onUpdate)
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        toast("Le suivi des revenus en temps réel est interrompu. Revenez sur cet écran pour actualiser.");
      }
    });
  earningsRealtimeSubscription = channel;
}

function downloadPayoutStatement() {
  const details = payoutDetailState;
  if (!details) {
    toast("Le relevé du versement n’est pas disponible.");
    return;
  }
  const { payout, earnings } = details;
  const content = [
    "RELEVÉ DE VERSEMENT TIKETI",
    `Événement : ${earnings.event_title}`,
    `Statut : ${payoutStatusLabel(payout.status)}`,
    `Brut : ${earningsMoney(payout.gross, earnings.currency)}`,
    `Commission : ${earningsMoney(payout.commission_amount, earnings.currency)}`,
    `Frais de paiement : ${earningsMoney(payout.payment_fees, earnings.currency)}`,
    `${payout.status === "received" ? "Net versé" : "Net à verser"} : ${earningsMoney(payout.net_amount, earnings.currency)}`,
    `Méthode : ${payoutMethodLabel(payout.method)}`,
    `Numéro : ${payout.phone || "[PLACEHOLDER]"}`,
    `Date : ${formatPayoutDate(payout.paid_at)}`,
    `Référence : ${payout.reference || "[PLACEHOLDER]"}`,
    `Réception confirmée : ${formatPayoutDate(payout.confirmed_by_organizer_at)}`
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `releve-versement-${payout.id}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderAdminPayouts() {
  stopEarningsRealtime();
  document.body.classList.add("in-screen");
  document.body.classList.remove("qr-screen", "scan-result-screen", "fullscreen-screen");
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
  screenView.hidden = false;
  screenView.innerHTML = `<section class="earnings-page admin-payouts-page">
    <div class="earnings-toolbar"><button class="create-back" type="button" data-admin-payout-back aria-label="Retour">‹</button><h1>Administration des versements</h1></div>
    <p class="earnings-muted">Les montants sont calculés par Supabase. Planifiez un versement et renseignez sa référence après le virement.</p>
    <div class="admin-payout-list" aria-live="polite"><p class="scan-access-message" role="status">Chargement des versements…</p></div>
  </section>`;
  loadAdminPayouts().catch((error) => {
    const list = screenView.querySelector(".admin-payout-list");
    if (list && new URLSearchParams(location.search).get("screen") === "admin-payouts") {
      list.innerHTML = `<p class="scan-access-error earnings-error" role="alert">${escapeHTML(error.message || "Impossible de charger les versements.")}</p>`;
    }
  });
}

async function loadAdminPayouts() {
  const result = await checkoutClient().functions.invoke("manage-event-payouts", { body: { action: "list" } });
  if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible de charger les versements."));
  if (!result.data || !Array.isArray(result.data.earnings) || !Array.isArray(result.data.payouts)) {
    throw new Error("Réponse de versement invalide.");
  }
  if (new URLSearchParams(location.search).get("screen") !== "admin-payouts") return;
  const payoutByEvent = new Map(result.data.payouts.map((payout) => [payout.event_id, payout]));
  const list = screenView.querySelector(".admin-payout-list");
  if (!list) return;
  if (!result.data.earnings.length) {
    list.innerHTML = `<section class="earnings-card"><p class="earnings-muted">Aucun événement à afficher.</p></section>`;
    return;
  }
  list.innerHTML = result.data.earnings.map((earnings) => {
    const payout = payoutByEvent.get(earnings.event_id);
    const feesKnown = earnings.payment_fees !== null && earnings.net_amount !== null;
    let action;
    if (!payout) {
      const hasPositiveNet = feesKnown && Number(earnings.net_amount) > 0;
      const canCreate = hasPositiveNet && Number(earnings.ticket_count) > 0 && Number(earnings.gross) > 0;
      action = `<button class="scan-access-primary admin-payout-create" type="button" data-create-event-payout="${escapeHTML(earnings.event_id)}" ${canCreate ? "" : "disabled"}>Planifier le versement</button>
        ${!feesKnown ? '<p class="admin-payout-note">Frais de paiement non confirmés : le versement ne peut pas être planifié.</p>' : !hasPositiveNet ? '<p class="admin-payout-note">Aucun montant net positif à verser pour le moment.</p>' : ""}`;
    } else if (payout.status === "planned") {
      action = `<form class="admin-payout-form" data-admin-payout-form data-payout-id="${escapeHTML(payout.id)}">
        <label>Méthode de versement
          <select name="method" required>
            <option value="">Choisir une méthode</option>
            <option value="mpesa">M-Pesa</option>
            <option value="airtel">Airtel Money</option>
            <option value="orange">Orange Money</option>
            <option value="afrimoney">Afrimoney</option>
            <option value="bank_transfer">Virement bancaire</option>
          </select>
        </label>
        <label>Numéro de réception
          <input name="phone" type="tel" autocomplete="tel" placeholder="[NUMÉRO]">
        </label>
        <label>Référence du virement
          <input name="reference" type="text" maxlength="200" required placeholder="[RÉFÉRENCE]">
        </label>
        <button class="scan-access-primary" type="submit">Enregistrer le virement</button>
      </form>`;
    } else {
      action = `<p class="admin-payout-note"><strong>${escapeHTML(payoutStatusLabel(payout.status))}</strong><br>Méthode : ${escapeHTML(payoutMethodLabel(payout.method))}<br>Référence : ${escapeHTML(payout.reference || "[PLACEHOLDER]")}</p>`;
    }
    return `<article class="earnings-card admin-payout-card">
      <h2>${escapeHTML(earnings.event_title)}</h2>
      <p class="admin-payout-amount"><span>Billets vendus</span><strong>${escapeHTML(earnings.ticket_count)}</strong></p>
      <p class="admin-payout-amount"><span>Brut</span><strong>${escapeHTML(earningsMoney(earnings.gross, earnings.currency))}</strong></p>
      <p class="admin-payout-amount"><span>Commission</span><strong>${escapeHTML(earningsMoney(earnings.commission_amount, earnings.currency))}</strong></p>
      <p class="admin-payout-amount"><span>Frais de paiement</span><strong>${escapeHTML(earningsMoney(earnings.payment_fees, earnings.currency))}</strong></p>
      <p class="admin-payout-amount"><span>Net</span><strong>${escapeHTML(earningsMoney(earnings.net_amount, earnings.currency))}</strong></p>
      ${payout ? `<p class="admin-payout-status"><span>Statut</span><strong>${escapeHTML(payoutStatusLabel(payout.status))}</strong></p>` : ""}
      ${action}
    </article>`;
  }).join("");
}

async function createAdminPayout(eventId, button) {
  button.disabled = true;
  try {
    const result = await checkoutClient().functions.invoke("manage-event-payouts", {
      body: { action: "create", event_id: eventId }
    });
    if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible de planifier le versement."));
    toast("Versement planifié. Renseignez la référence après le virement.");
    renderAdminPayouts();
  } catch (error) {
    button.disabled = false;
    toast(error.message || "Impossible de planifier le versement.");
  }
}

async function submitAdminPayoutForm(form) {
  const submitButton = form.querySelector('[type="submit"]');
  submitButton.disabled = true;
  try {
    const result = await checkoutClient().functions.invoke("manage-event-payouts", {
      body: {
        action: "start",
        payout_id: form.dataset.payoutId,
        method: form.elements.namedItem("method").value,
        phone: form.elements.namedItem("phone").value.trim(),
        reference: form.elements.namedItem("reference").value.trim()
      }
    });
    if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible d’enregistrer le virement."));
    toast("Virement enregistré. L’organisateur peut confirmer la réception.");
    renderAdminPayouts();
  } catch (error) {
    submitButton.disabled = false;
    toast(error.message || "Impossible d’enregistrer le virement.");
  }
}

function updateNotificationDot() {
  const dot = $('.iconbtn[aria-label="Notifications"] .dot');
  if (dot) dot.hidden = !notifications.some((notification) => !notification.read);
}

function renderNotifications() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
  updateNotificationDot();
  const visible = notifications.filter((notification) => notificationFilter === "Toutes" || notification.type === notificationFilter);
  const hasNotifications = notifications.length > 0;
  const items = visible.length
    ? visible.map((notification) => `<button class="notification-card ${notification.read ? "" : "unread"}" type="button" data-notification-id="${notification.id}" ${notification.eventId ? `data-event-id="${notification.eventId}"` : ""}>
        <span class="notification-icon" aria-hidden="true">${notification.icon}</span>
        <span class="notification-copy"><strong>${escapeHTML(notification.title)}</strong><p>${escapeHTML(notification.text)}</p><small>${escapeHTML(notification.time)}</small></span>
        ${notification.read ? "" : '<span class="notification-unread-dot" aria-label="Non lue"></span>'}
      </button>`).join("")
    : '<div class="notification-empty">Aucune notification dans cette catégorie.</div>';
  screenView.innerHTML = `<section class="notifications-page">
      <div class="notifications-toolbar">
        <button class="create-back" type="button" data-notifications-back aria-label="Retour">‹</button>
        <h1>Notifications</h1>
        ${hasNotifications ? '<button class="notifications-read-all" type="button" data-mark-notifications-read>Tout marquer comme lu</button>' : ""}
      </div>
      ${hasNotifications ? `<div class="notifications-filters">${NOTIFICATION_FILTERS.map((filter) => `<button class="notifications-filter ${filter === notificationFilter ? "active" : ""}" type="button" data-notification-filter="${escapeHTML(filter)}">${escapeHTML(filter)}</button>`).join("")}</div>` : ""}
      <div class="notification-list">${items}</div>
    </section>`;
}

function renderSettings() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "compte.html"));
  const icons = {
    push: '<path d="M12 22a2.25 2.25 0 0 0 2.24-2h-4.48A2.25 2.25 0 0 0 12 22Zm7-5-1.6-1.8v-4.1a5.4 5.4 0 0 0-4.4-5.3V5a1 1 0 1 0-2 0v.8a5.4 5.4 0 0 0-4.4 5.3v4.1L5 17v1h14z"/>',
    email: '<path d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm9 7.2L20 7H4l8 5.2Z"/><path d="m3 18 6.7-5-6.7-4.4V18Zm18 0v-9.4L14.3 13l6.7 5Z"/>',
    reminders: '<path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h8.3a7 7 0 0 1-1.1-2H5V8h14v4.1a7 7 0 0 1 2 .8V6a2 2 0 0 0-2-2ZM7 10h3v3H7v-3Zm5 0h3v3h-3v-3Zm-5 5h3v3H7v-3Zm5 0h3v3h-3v-3Zm9 2h-3v-3h-2v5h5v-2Z"/>',
    language: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 9h-3a15.4 15.4 0 0 0-1.2-5A8 8 0 0 1 18.9 11ZM12 4.1c.9 1.2 1.6 3.9 1.9 6.9h-3.8c.3-3 1-5.7 1.9-6.9ZM4.1 13h3a15.4 15.4 0 0 0 1.2 5A8 8 0 0 1 4.1 13Zm3-2h-3a8 8 0 0 1 4.2-5 15.4 15.4 0 0 0-1.2 5Zm4.9 8.9c-.9-1.2-1.6-3.9-1.9-6.9h3.8c-.3 3-1 5.7-1.9 6.9Zm1.9-8.9h-3.8c.3-3 1-5.7 1.9-6.9.9 1.2 1.6 3.9 1.9 6.9Zm.8 7a15.4 15.4 0 0 0 1.2-5h3a8 8 0 0 1-4.2 5Z"/>',
    currency: '<circle cx="12" cy="12" r="10"/><path fill="#fff" d="M13 6v1.1c1.4.3 2.3 1.2 2.5 2.4h-2c-.2-.6-.7-.9-1.5-.9-.9 0-1.4.4-1.4 1 0 .5.4.8 1.5 1l.9.2c1.9.4 2.8 1.3 2.8 2.8 0 1.5-1.1 2.6-2.8 2.9V18h-2v-1.5c-1.7-.3-2.7-1.3-2.9-2.8h2.1c.2.7.8 1.1 1.7 1.1s1.5-.4 1.5-1.1c0-.5-.4-.8-1.5-1l-.9-.2c-1.8-.4-2.7-1.3-2.7-2.7 0-1.4 1.1-2.4 2.7-2.7V6h2Z"/>'
  };
  const icon = (name) => `<svg class="settings-icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
  const toggle = (key, label) => `<div class="settings-row">
    ${icon(key)}<span class="settings-label">${label}</span>
    <button class="settings-toggle" type="button" data-settings-toggle="${key}" aria-label="${label}" aria-pressed="${appSettings[key]}"><span></span></button>
  </div>`;
  screenView.innerHTML = `<section class="settings-page">
      <div class="settings-toolbar"><button class="create-back" type="button" data-settings-back aria-label="Retour">‹</button><h1>Paramètres</h1></div>
      <h2 class="settings-heading">Notifications</h2>
      <section class="settings-group" aria-label="Préférences de notification">
        ${toggle("push", "Notifications push")}
        ${toggle("email", "Notifications par email")}
        ${toggle("reminders", "Rappels d’événement")}
      </section>
      <h2 class="settings-heading">Préférences</h2>
      <section class="settings-group" aria-label="Préférences de l’application">
        <label class="settings-row">${icon("language")}<span class="settings-label">Langue</span>
          <select class="settings-select" data-setting-select="language" aria-label="Langue">
            <option value="fr" ${appSettings.language === "fr" ? "selected" : ""}>Français</option><option value="en" ${appSettings.language === "en" ? "selected" : ""}>English</option>
          </select>
        </label>
        <label class="settings-row">${icon("currency")}<span class="settings-label">Devise</span>
          <select class="settings-select" data-setting-select="currency" aria-label="Devise">
            <option value="USD" ${appSettings.currency === "USD" ? "selected" : ""}>USD ($)</option><option value="CDF" ${appSettings.currency === "CDF" ? "selected" : ""}>CDF (FC)</option>
          </select>
        </label>
      </section>
    </section>`;
}

function renderTickets() {
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "mes-billets.html"));
  const cards = tickets.map((ticket) => {
    const event = EV.find((item) => item.id === ticket.eventId);
    return `<article class="wallet-ticket" role="link" tabindex="0" data-ticket-detail="${ticket.id}" aria-label="Ouvrir le ticket ${escapeHTML(event.t)}">
        <div class="wallet-ticket-cover" role="img" aria-label="Affiche de ${escapeHTML(event.t)}" style="--event-gradient:${event.g};--ticket-image:url('${escapeHTML(event.image)}')"><span>TIKETI</span></div>
        <div class="wallet-ticket-perforation" aria-hidden="true"></div>
        <div class="wallet-ticket-info">
          <span class="wallet-ticket-category">${escapeHTML(event.c)}</span>
          <h2>${escapeHTML(event.t)}</h2>
          <p class="wallet-ticket-meta">${escapeHTML(event.d)}</p>
          <p class="wallet-ticket-meta">${escapeHTML(event.l)}</p>
          <div class="wallet-ticket-footer"><strong>${ticket.price} $</strong></div>
        </div>
      </article>`;
  }).join("");
  screenView.innerHTML = `<section class="tickets-page">
      <div class="tickets-toolbar"><button class="create-back" type="button" data-tickets-back aria-label="Retour">‹</button><h1>Mes tickets</h1></div>
      <div class="ticket-list">${cards}</div>
    </section>`;
}

function renderTicketQr(value) {
  if (window.QRCode) {
    return `<div class="ticket-qr ticket-qr-live" role="img" aria-label="Code QR du ticket ${escapeHTML(value)}" data-qr-value="${escapeHTML(value)}"></div>`;
  }
  return `<p class="ticket-qr-unavailable" role="status">QR indisponible. Réessaie quand la connexion sera rétablie.</p>`;
}

function renderTicketDetail(id) {
  const ticket = tickets.find((item) => item.id === id);
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "mes-billets.html"));
  const event = ticket && EV.find((item) => item.id === ticket.eventId);
  if (!ticket || !event) {
    screenView.innerHTML = '<div class="event-not-found">Ticket introuvable.<button class="screen-cancel" type="button" data-tickets-back>Retour aux tickets</button></div>';
    return;
  }
  screenView.innerHTML = `<section class="ticket-detail-page">
      <div class="ticket-detail-toolbar"><button class="create-back" type="button" data-tickets-back aria-label="Retour">‹</button><h1>Votre ticket</h1></div>
      <article class="ticket-detail-card" style="--event-gradient:${event.g}">
        <div class="ticket-detail-art"><span class="ticket-detail-brand">Votre billet</span><span class="wallet-ticket-status">CONFIRMÉ</span></div>
        <div class="ticket-detail-body">
          <h2>${escapeHTML(event.t)}</h2>
          <p class="ticket-detail-meta">${escapeHTML(event.d)}<br>${escapeHTML(event.l)}, Kinshasa</p>
          <div class="ticket-qr-wrap">
            <span class="ticket-qr-label">VALIDATION DU TICKET</span>
            ${renderTicketQr(ticket.id)}
          </div>
          <p class="ticket-number">N° ${escapeHTML(ticket.id)}</p>
          <div class="ticket-detail-info"><span>Catégorie <strong>${escapeHTML(ticket.category)}</strong></span><strong>${ticket.price} $</strong></div>
        </div>
      </article>
    </section>`;
  const qrNode = screenView.querySelector(".ticket-qr-live");
  if (qrNode && window.QRCode) {
    new window.QRCode(qrNode, {
      text: qrNode.dataset.qrValue,
      width: 190,
      height: 190,
      colorDark: "#17151c",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.H
    });
  }
}

function renderPurchasedTickets() {
  const tickets = checkoutState.tickets || [];
  document.body.classList.add("in-screen");
  screenView.hidden = false;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "mes-billets.html"));
  screenView.innerHTML = `<section class="tickets-page">
    <div class="tickets-toolbar"><button class="create-back" type="button" data-purchased-back aria-label="Retour">‹</button><h1>Mes billets</h1><span class="tickets-count">${tickets.length} billets</span></div>
    <div class="ticket-list">${tickets.map((ticket) => `<article class="ticket-detail-card purchased-ticket">
      <div class="ticket-detail-art" style="--event-gradient:linear-gradient(120deg,var(--accent),#06284d)"><span class="ticket-detail-brand">Tiketi · Billet</span><span class="wallet-ticket-status">CONFIRMÉ</span></div>
      <div class="ticket-detail-body">
        <h2>${escapeHTML(ticket.event_title)}</h2>
        <p class="ticket-detail-meta">${escapeHTML(ticket.event_date)}<br>${escapeHTML(ticket.venue)}</p>
        <div class="ticket-qr-wrap"><span class="ticket-qr-label">PRÉSENTE CE CODE À L’ENTRÉE</span>${renderTicketQr(ticket.ticket_code)}</div>
        <p class="ticket-number">N° ${escapeHTML(ticket.ticket_code)}</p>
        <div class="ticket-detail-info"><span>Catégorie <strong>${escapeHTML(ticket.category_name)}</strong></span><strong>${serverMoney(ticket.paid_amount, ticket.currency)}</strong></div>
      </div>
    </article>`).join("")}</div>
  </section>`;
  screenView.querySelectorAll(".ticket-qr-live").forEach((qrNode) => {
    new window.QRCode(qrNode, {
      text: qrNode.dataset.qrValue,
      width: 210,
      height: 210,
      colorDark: "#17151c",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.H
    });
  });
}

async function loadPurchasedTickets() {
  const client = checkoutClient();
  const result = await client.functions.invoke("get-order-tickets", {
    body: {
      order_id: checkoutState.order.id,
      reference: checkoutState.payment.reference
    }
  });
  if (result.error) throw new Error(await functionErrorMessage(result.error, "Impossible de charger les billets."));
  checkoutState.tickets = result.data.tickets;
  navigateTo("purchased-tickets");
}

function renderRoute() {
  stopScanRealtime();
  stopEarningsRealtime();
  const params = new URLSearchParams(location.search);
  const screen = params.get("screen");
  const isScannerFlow = ["ticket-scanner", "scan-result"].includes(screen);
  if (!isScannerFlow && scannerState.sessionId) endScannerSession();
  if (isScannerFlow && scannerState.eventId && params.get("id") !== scannerState.eventId) endScannerSession();
  document.body.classList.toggle("qr-screen", ["qr-scan", "ticket-scanner", "scan-result"].includes(screen));
  document.body.classList.toggle("scan-result-screen", screen === "scan-result");
  document.body.classList.toggle("fullscreen-screen", screen === "ticket-detail");
  document.body.classList.toggle("payment-screen", ["order", "payment", "payment-confirmation", "payment-result"].includes(screen));
  if (screen === "search") {
    renderSearch();
    return;
  }
  if (screen === "event") {
    renderEvent(params.get("id"));
    return;
  }
  if (screen === "order") {
    if (!checkoutState.eventId) checkoutState.eventId = params.get("id");
    renderOrder();
    return;
  }
  if (screen === "payment") {
    renderPayment();
    return;
  }
  if (screen === "payment-confirmation") {
    renderPaymentPending();
    return;
  }
  if (screen === "payment-result") {
    renderPaymentResult(checkoutState.payment && checkoutState.payment.status === "paid", checkoutState.payment || {});
    return;
  }
  if (screen === "signup") {
    renderSignup();
    return;
  }
  if (screen === "login") {
    renderLogin();
    return;
  }
  if (screen === "email-confirmation") {
    renderEmailConfirmation();
    return;
  }
  if (screen === "password-reset") {
    renderPasswordReset();
    return;
  }
  if (screen === "password-update") {
    renderPasswordUpdate();
    return;
  }
  if (screen === "auth-callback") {
    renderAuthCallback();
    return;
  }
  if (screen === "profile") {
    renderProfile();
    return;
  }
  if (screen === "about") {
    renderAbout();
    return;
  }
  if (screen === "support") {
    renderSupport();
    return;
  }
  if (screen === "my-events") {
    renderMyEvents();
    return;
  }
  if (screen === "create-event") {
    renderCreateEvent();
    return;
  }
  if (screen === "invite-design") {
    renderInviteDesign();
    return;
  }
  if (screen === "guest-list") {
    renderGuestList();
    return;
  }
  if (screen === "send-invitations") {
    renderSendInvitations();
    return;
  }
  if (screen === "qr-scan") {
    navigateTo("scan-access");
    return;
  }
  if (screen === "scan-access") {
    renderScanAccess();
    return;
  }
  if (screen === "organizer-staff") {
    renderOrganizerStaff(params.get("id"));
    return;
  }
  if (screen === "staff-event") {
    renderStaffEvent(params.get("id"));
    return;
  }
  if (screen === "ticket-scanner") {
    renderTicketScanner(params.get("id"));
    return;
  }
  if (screen === "scan-result") {
    renderScanResult();
    return;
  }
  if (screen === "scan-history") {
    renderScanHistory(params.get("id"));
    return;
  }
  if (screen === "event-tracking") {
    renderEventTracking(params.get("id"));
    return;
  }
  if (screen === "payouts") {
    renderEventPayouts(params.get("id"));
    return;
  }
  if (screen === "payout-detail") {
    renderPayoutDetail(params.get("id"));
    return;
  }
  if (screen === "admin-payouts") {
    renderAdminPayouts();
    return;
  }
  if (screen === "tracking") {
    renderTracking();
    return;
  }
  if (screen === "notifications") {
    renderNotifications();
    return;
  }
  if (screen === "settings") {
    renderSettings();
    return;
  }
  if (screen === "tickets") {
    renderTickets();
    return;
  }
  if (screen === "ticket-detail") {
    renderTicketDetail(params.get("id"));
    return;
  }
  if (screen === "purchased-tickets") {
    if (checkoutState.tickets) renderPurchasedTickets();
    else loadPurchasedTickets().catch((error) => {
      screenView.hidden = false;
      screenView.innerHTML = `<p class="checkout-error" role="alert">${escapeHTML(error.message)}</p>`;
    });
    return;
  }
  document.body.classList.remove("in-screen");
  screenView.hidden = true;
  screenView.innerHTML = "";
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.getAttribute("href") === "index.html"));
}

function navigateTo(screen, id) {
  const url = new URL(location.href);
  url.search = "";
  if (screen) {
    url.searchParams.set("screen", screen);
    if (id !== undefined) url.searchParams.set("id", id);
  }
  history.pushState({}, "", url);
  renderRoute();
  window.scrollTo(0, 0);
}

function updateHomeHeader() {
  const top = $(".top");
  const hero = $("#hero");
  if (!top || !hero) return;
  top.classList.toggle("scrolled", hero.getBoundingClientRect().bottom <= top.offsetHeight);
}

let tt;
function toast(message) { const el = $("#toast"); if (message) el.textContent = message; el.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("show"), 1800); }
let appSupabaseClientInstance = null;
let scanRealtimeSubscription = null;
let earningsRealtimeSubscription = null;
let authReturnScreen = "profile";
let authReturnId = null;
let generatedEventScanCode = null;
let generatedEventScanCodeId = null;
let payoutDetailState = null;
const scannerState = {
  eventId: null,
  eventTitle: null,
  sessionId: null,
  heartbeatTimer: null,
  mediaStream: null,
  detector: null,
  scanLoopTimer: null,
  html5Scanner: null,
  html5Started: false,
  processing: false,
  result: null,
  historyFilter: "all",
  flashlightOn: false
};
function checkoutClient() {
  const config = window.TIKETI_CONFIG;
  if (!config || !config.supabaseUrl || !config.supabaseAnonKey || !window.supabase) {
    const error = new Error("Connexion indisponible.");
    error.code = "SUPABASE_CONFIG_MISSING";
    throw error;
  }
  if (!appSupabaseClientInstance) {
    appSupabaseClientInstance = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  }
  return appSupabaseClientInstance;
}

function authRedirectUrl(screen) {
  const redirectUrl = new URL(location.pathname, location.origin);
  redirectUrl.searchParams.set("screen", screen);
  return redirectUrl.toString();
}

function authErrorMessage(error, fallback) {
  const code = String(error && error.code || "").toLowerCase();
  const message = String(error && error.message || "");
  const normalizedMessage = message.toLowerCase();
  if (!navigator.onLine || /failed to fetch|networkerror|network request failed/.test(normalizedMessage)) {
    return "Connexion Internet indisponible. Vérifie ton réseau puis réessaie.";
  }
  if (code === "invalid_credentials") return "E-mail ou mot de passe incorrect.";
  if (code === "email_not_confirmed" || normalizedMessage.includes("email not confirmed")) {
    return "Adresse e-mail non confirmée. Saisis le code reçu ou ouvre le lien de confirmation.";
  }
  if (code === "over_email_send_rate_limit" || normalizedMessage.includes("email rate limit exceeded")) {
    return "Trop de demandes d’e-mail. Réessaie plus tard ou contacte l’assistance.";
  }
  return message || fallback;
}

function mediaPublicUrl(path) {
  if (!path) return "";
  const result = checkoutClient().storage.from(MEDIA_BUCKET).getPublicUrl(path);
  return result.data && result.data.publicUrl ? result.data.publicUrl : "";
}

async function prepareProfileAvatar(file) {
  const extensionTypes = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    avif: "image/avif", gif: "image/gif", heic: "image/heic", heif: "image/heif"
  };
  const extension = file.name.split(".").pop().toLowerCase();
  const type = file.type || extensionTypes[extension] || "";
  if (!ALLOWED_IMAGE_TYPES.has(type)) {
    throw new Error("Choisissez une photo JPEG, PNG, WebP, AVIF, GIF ou HEIC.");
  }
  const source = file.type ? file : new File([file], file.name, { type });
  let bitmap;
  let objectUrl = "";
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(source);
    } else {
      objectUrl = URL.createObjectURL(source);
      bitmap = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("La photo n’a pas pu être lue."));
        image.src = objectUrl;
      });
    }
  } catch {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    validateImageFile(source);
    return source;
  }
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && source.size <= MAX_MEDIA_BYTES) return source;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cette photo n’a pas pu être optimisée. Essayez une autre image.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.84));
    if (!blob) throw new Error("Cette photo n’a pas pu être optimisée. Essayez une autre image.");
    const optimized = new File([blob], `profile-${Date.now()}.jpg`, { type: "image/jpeg" });
    validateImageFile(optimized);
    return optimized;
  } finally {
    if (typeof bitmap.close === "function") bitmap.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function validateImageFile(file) {
  if (!file) return;
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error("Choisissez une image JPEG, PNG, WebP, AVIF, GIF ou HEIC.");
  }
  if (file.size > MAX_MEDIA_BYTES) {
    throw new Error("L’image ne doit pas dépasser 8 Mo.");
  }
}

async function uploadMediaFile(file, userId, pathParts) {
  validateImageFile(file);
  if (!userId) throw new Error("Connectez-vous pour enregistrer une image.");
  const extension = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/gif": "gif",
    "image/heic": "heic",
    "image/heif": "heif"
  }[file.type];
  if (!extension) throw new Error("Format d’image non pris en charge.");
  const randomPart = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, "0")).join("");
  const path = [userId, ...pathParts, `${Date.now()}-${randomPart}.${extension}`].join("/");
  const result = await checkoutClient().storage.from(MEDIA_BUCKET).upload(path, file, {
    cacheControl: "31536000",
    contentType: file.type,
    upsert: false
  });
  if (result.error) throw result.error;
  return path;
}

async function persistEventMedia(eventId, userId) {
  const client = checkoutClient();
  const values = {};
  if (eventDraft.coverImageFile) {
    eventDraft.coverImagePath = await uploadMediaFile(eventDraft.coverImageFile, userId, ["events", eventId, "cover"]);
    eventDraft.coverImageFile = null;
  }
  if (eventDraft.coverImageChanged) values.cover_image_path = eventDraft.coverImagePath;
  else if (eventDraft.coverImagePath) values.cover_image_path = eventDraft.coverImagePath;
  if (eventDraft.invitationImageFile) {
    eventDraft.invitationImagePath = await uploadMediaFile(eventDraft.invitationImageFile, userId, ["events", eventId, "invitation"]);
    eventDraft.invitationImageFile = null;
  }
  if (eventDraft.invitationImageChanged) {
    values.invitation_image_path = eventDraft.invitationImagePath;
  }
  if (!Object.keys(values).length) return;
  const result = await client.from("events").update(values).eq("id", eventId).eq("organizer_id", userId).select("id").maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new Error("L’événement n’a pas été trouvé ou vous n’êtes pas son organisateur.");
  eventDraft.coverImageChanged = false;
  eventDraft.invitationImageChanged = false;
}

async function persistEditedEvent(eventId, userId) {
  if (!eventId || !userId) throw new Error("Connectez-vous pour modifier cet événement.");
  if (eventDraft.coverImageFile) {
    eventDraft.coverImagePath = await uploadMediaFile(eventDraft.coverImageFile, userId, ["events", eventId, "cover"]);
    eventDraft.coverImageFile = null;
  }
  const values = {
    title: eventDraft.title.trim(),
    event_type: selectedEventType,
    event_date: eventDraft.date,
    event_time: eventDraft.time,
    venue: eventDraft.venue.trim(),
    description: eventDraft.description.trim(),
    ticket_currency: eventDraft.ticketCurrency
  };
  if (eventDraft.coverImageChanged) values.cover_image_path = eventDraft.coverImagePath;

  const result = await checkoutClient().from("events")
    .update(values)
    .eq("id", eventId)
    .eq("organizer_id", userId)
    .select("id")
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new Error("L’événement n’a pas été trouvé ou vous n’êtes pas son organisateur.");
  eventDraft.coverImageChanged = false;
}

async function saveProfileName(user, name) {
  const client = checkoutClient();
  const metadataResult = await client.auth.updateUser({ data: { full_name: name, name } });
  if (metadataResult.error) throw metadataResult.error;
  const profileResult = await client.from("profiles").upsert({
    user_id: user.id,
    display_name: name
  }, { onConflict: "user_id" });
  if (profileResult.error) throw profileResult.error;
  currentAuthUser = metadataResult.data.user || { ...user, user_metadata: { ...user.user_metadata, full_name: name } };
  currentProfileData = { ...(currentProfileData || {}), display_name: name };
  profileLoadedForUser = user.id;
}

function initializeAuthSession() {
  const config = window.TIKETI_CONFIG;
  if (!config || !config.supabaseUrl || !config.supabaseAnonKey || !window.supabase) return;
  try {
    checkoutClient().auth.onAuthStateChange((event, session) => {
      hasAuthenticatedSession = Boolean(session);
      const nextUser = session ? session.user : null;
      const userChanged = (currentAuthUser && currentAuthUser.id) !== (nextUser && nextUser.id);
      if (userChanged) {
        currentProfileData = null;
        profileLoadedForUser = null;
        profileLoadingForUser = null;
        invitationTemplatesLoadSequence += 1;
        invitationTemplates = [];
        invitationTemplatesOwnerId = null;
        invitationTemplatesAdmin = false;
        invitationTemplatesLoadState = "idle";
        invitationTemplatesLoadError = "";
        guestListLoadSequence += 1;
        guests = [];
        guestListLoadState = "idle";
        guestListLoadError = "";
        guestListEventId = null;
        invitationPdfFiles.clear();
        guestSendPendingConfirmation.clear();
        if (selectedInvitationTemplate && !selectedInvitationTemplate.public
          && selectedInvitationTemplate.cree_par !== (nextUser && nextUser.id)) {
          selectedInvitationTemplate = null;
          invitationTemplateDraft = null;
          invitePaletteChanged = false;
        }
      }
      currentAuthUser = nextUser;
      const currentScreen = new URLSearchParams(location.search).get("screen");
      if (currentScreen === "invite-design" && !selectedInvitationTemplate) renderInvitationTemplateGallery();
      if (userChanged && currentScreen === "guest-list") renderGuestList();
      if (userChanged && currentScreen === "send-invitations") navigateTo("guest-list");
      if (event === "PASSWORD_RECOVERY") {
        if (currentScreen === "auth-callback") navigateTo("password-update");
        return;
      }
      if (!session) {
        if (event === "INITIAL_SESSION" && currentScreen === "auth-callback") {
          setTimeout(() => {
            if (new URLSearchParams(location.search).get("screen") !== "auth-callback") return;
            sessionStorage.removeItem("tiketi-oauth-return-screen");
            sessionStorage.removeItem("tiketi-oauth-return-id");
            if (sessionStorage.getItem("tiketi-pending-confirmation-contact")) {
              navigateTo("email-confirmation");
            } else {
              navigateTo("login");
              toast("Lien invalide ou expiré. Connecte-toi ou demande un nouveau lien.");
            }
          }, 0);
        }
        return;
      }

      setTimeout(() => {
        const currentScreen = new URLSearchParams(location.search).get("screen");
        const pendingScreen = sessionStorage.getItem("tiketi-oauth-return-screen");
        if (currentScreen === "auth-callback") {
          const pendingId = sessionStorage.getItem("tiketi-oauth-return-id");
          sessionStorage.removeItem("tiketi-oauth-return-screen");
          sessionStorage.removeItem("tiketi-oauth-return-id");
          const allowedScreens = ["profile", "my-events", "create-event", "scan-access", "staff-event", "ticket-scanner", "scan-history"];
          navigateTo(allowedScreens.includes(pendingScreen) ? pendingScreen : "profile", pendingId || undefined);
          toast("Connexion effectuée.");
          return;
        }

        if (event === "INITIAL_SESSION" && currentScreen === "profile") renderProfile();
      }, 0);
    });
  } catch (error) {
    console.error("Initialisation de la session Supabase impossible.", error);
  }
}

async function startSocialSignIn(button) {
  const provider = button.dataset.social === "Google" ? "google" : "facebook";
  button.disabled = true;
  try {
    sessionStorage.setItem("tiketi-oauth-return-screen", authReturnScreen || "profile");
    sessionStorage.setItem("tiketi-oauth-return-id", authReturnId || "");
    const options = { redirectTo: authRedirectUrl("auth-callback") };
    if (provider === "facebook") options.scopes = "email";
    const result = await checkoutClient().auth.signInWithOAuth({ provider, options });
    if (result.error) throw result.error;
  } catch (error) {
    sessionStorage.removeItem("tiketi-oauth-return-screen");
    sessionStorage.removeItem("tiketi-oauth-return-id");
    button.disabled = false;
    toast(error.message || `Connexion avec ${button.dataset.social} impossible.`);
  }
}

function stopScanRealtime() {
  if (!scanRealtimeSubscription || !appSupabaseClientInstance) return;
  appSupabaseClientInstance.removeChannel(scanRealtimeSubscription);
  scanRealtimeSubscription = null;
}

function stopEarningsRealtime() {
  if (!earningsRealtimeSubscription || !appSupabaseClientInstance) return;
  appSupabaseClientInstance.removeChannel(earningsRealtimeSubscription);
  earningsRealtimeSubscription = null;
}

async function submitAuthForm(form, isSignup) {
  const rawContact = form.elements.namedItem("contact").value.trim();
  const isEmail = rawContact.includes("@");
  const contact = isEmail ? rawContact.toLowerCase() : rawContact;
  const password = form.elements.namedItem("password").value;
  const name = isSignup ? form.elements.namedItem("name").value.trim() : "";
  if (isSignup && (!name || password.length < 8)) {
    toast("Indiquez votre nom et un mot de passe de 8 caractères minimum.");
    return;
  }

  const credentials = isEmail ? { email: contact, password } : { phone: contact, password };
  try {
    const client = checkoutClient();
    const result = isSignup
      ? await client.auth.signUp({
          ...credentials,
          options: {
            data: { full_name: name, name },
            ...(isEmail ? { emailRedirectTo: authRedirectUrl("auth-callback") } : {})
          }
        })
      : await client.auth.signInWithPassword(credentials);
    if (result.error) throw result.error;
    if (!result.data.session) {
      if (isSignup && result.data.user) {
        hasAuthenticatedSession = false;
        currentAuthUser = result.data.user;
        sessionStorage.setItem("tiketi-pending-confirmation-contact", contact);
        sessionStorage.setItem("tiketi-pending-confirmation-kind", credentials.email ? "email" : "phone");
        authReturnScreen = "profile";
        authReturnId = null;
        navigateTo("email-confirmation");
        toast(credentials.email ? "Vérifie ton e-mail : saisis le code reçu ou ouvre le lien de confirmation." : "Un code de confirmation a été envoyé par SMS.");
      } else {
        toast(isSignup
          ? "Impossible de terminer la création du compte."
          : "Une confirmation de connexion est nécessaire avant de continuer.");
      }
      return;
    }

    hasAuthenticatedSession = true;
    currentAuthUser = result.data.user || result.data.session.user;
    const accountName = String(currentAuthUser.user_metadata && (currentAuthUser.user_metadata.full_name || currentAuthUser.user_metadata.name) || name || "").trim();
    let profileSyncError = null;
    if (isSignup && accountName) {
      try {
        await saveProfileName(currentAuthUser, accountName);
      } catch (error) {
        profileSyncError = error;
        console.error("Le compte est connecté, mais le nom du profil n’a pas pu être synchronisé.", error);
      }
    }
    sessionStorage.removeItem("tiketi-pending-confirmation-contact");
    sessionStorage.removeItem("tiketi-pending-confirmation-kind");
    const nextScreen = authReturnScreen;
    const nextId = authReturnId;
    authReturnScreen = "profile";
    authReturnId = null;
    navigateTo(nextScreen, nextId);
    toast(profileSyncError
      ? `Connexion effectuée, mais le profil n’a pas pu être synchronisé : ${profileSyncError.message}`
      : isSignup ? "Compte créé et connecté." : "Connexion effectuée.");
  } catch (error) {
    const errorCode = String(error.code || "").toLowerCase();
    const errorMessage = String(error.message || "").toLowerCase();
    const confirmationRequired = isEmail
      ? errorCode === "email_not_confirmed" || errorMessage.includes("email not confirmed")
      : errorCode === "phone_not_confirmed" || errorMessage.includes("phone not confirmed");
    if (!isSignup && confirmationRequired) {
      sessionStorage.setItem("tiketi-pending-confirmation-contact", contact);
      sessionStorage.setItem("tiketi-pending-confirmation-kind", isEmail ? "email" : "phone");
      navigateTo("email-confirmation");
      return;
    }
    toast(authErrorMessage(error, "Impossible de se connecter à Supabase."));
  }
}

async function resendSignupConfirmation(button) {
  const contact = sessionStorage.getItem("tiketi-pending-confirmation-contact");
  if (!contact) {
    toast("Aucune confirmation en attente.");
    return;
  }
  button.disabled = true;
  try {
    const isEmail = contact.includes("@");
    const request = {
      type: "signup",
      ...(isEmail
        ? {
            email: contact,
            options: { emailRedirectTo: authRedirectUrl("auth-callback") }
          }
        : { phone: contact })
    };
    const result = await checkoutClient().auth.resend({
      ...request
    });
    if (result.error) throw result.error;
    toast(isEmail ? "Lien de confirmation renvoyé par e-mail." : "Code de confirmation renvoyé par SMS.");
  } catch (error) {
    toast(authErrorMessage(error, "Impossible de renvoyer la confirmation."));
  } finally {
    button.disabled = false;
  }
}

async function verifySignupConfirmation(form) {
  const contact = sessionStorage.getItem("tiketi-pending-confirmation-contact");
  const token = String(form.elements.namedItem("token").value || "").trim();
  if (!contact || !token) {
    toast("Saisissez le code de confirmation reçu.");
    return;
  }
  const kind = sessionStorage.getItem("tiketi-pending-confirmation-kind");
  try {
    const result = await checkoutClient().auth.verifyOtp({
      ...(kind === "phone" ? { phone: contact } : { email: contact }),
      token,
      type: "signup"
    });
    if (result.error) throw result.error;
    sessionStorage.removeItem("tiketi-pending-confirmation-contact");
    sessionStorage.removeItem("tiketi-pending-confirmation-kind");
    const user = result.data.user || result.data.session && result.data.session.user;
    if (user) {
      currentAuthUser = user;
      hasAuthenticatedSession = Boolean(result.data.session);
      const name = String(user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name) || "").trim();
      if (name) {
        try {
          await saveProfileName(user, name);
        } catch (error) {
          console.error("Le nom du profil n’a pas pu être synchronisé après confirmation.", error);
          if (result.data.session) {
            navigateTo("profile");
            toast(`Coordonnées confirmées, mais le profil n’a pas pu être synchronisé : ${error.message}`);
            return;
          }
          toast(`Coordonnées confirmées, mais le profil n’a pas pu être synchronisé : ${error.message}`);
          return;
        }
      }
    }
    if (result.data.session) {
      navigateTo("profile");
      toast("Coordonnées confirmées.");
    } else {
      navigateTo("login");
      toast("Coordonnées confirmées. Connectez-vous.");
    }
  } catch (error) {
    toast(authErrorMessage(error, "Code de confirmation invalide ou expiré."));
  }
}

async function requestPasswordReset(form) {
  const email = String(form.elements.namedItem("email").value || "").trim().toLowerCase();
  const button = form.querySelector('button[type="submit"]');
  if (!email) {
    toast("Saisis l’adresse e-mail de ton compte.");
    return;
  }
  button.disabled = true;
  try {
    const result = await checkoutClient().auth.resetPasswordForEmail(email, {
      redirectTo: authRedirectUrl("password-update")
    });
    if (result.error) throw result.error;
    form.reset();
    toast("Si un compte correspond à cette adresse, un e-mail de réinitialisation a été envoyé.");
  } catch (error) {
    toast(authErrorMessage(error, "Impossible d’envoyer le lien de réinitialisation."));
  } finally {
    button.disabled = false;
  }
}

async function updateRecoveredPassword(form) {
  const password = String(form.elements.namedItem("password").value || "");
  const passwordConfirm = String(form.elements.namedItem("passwordConfirm").value || "");
  const button = form.querySelector('button[type="submit"]');
  if (password.length < 8) {
    toast("Le mot de passe doit contenir au moins 8 caractères.");
    return;
  }
  if (password !== passwordConfirm) {
    toast("Les deux mots de passe ne correspondent pas.");
    return;
  }

  button.disabled = true;
  try {
    const client = checkoutClient();
    const sessionResult = await client.auth.getSession();
    if (sessionResult.error) throw sessionResult.error;
    if (!sessionResult.data.session) {
      throw new Error("Ce lien est invalide ou expiré. Demande un nouveau lien de réinitialisation.");
    }
    const result = await client.auth.updateUser({ password });
    if (result.error) throw result.error;
    currentAuthUser = result.data.user || sessionResult.data.session.user;
    hasAuthenticatedSession = true;
    form.reset();
    navigateTo("profile");
    toast("Mot de passe mis à jour.");
  } catch (error) {
    toast(authErrorMessage(error, "Impossible de mettre à jour le mot de passe."));
  } finally {
    button.disabled = false;
  }
}

document.addEventListener("click", async (ev) => {
  const tab = ev.target.closest(".tab");
  if (tab) {
    tab.classList.remove("is-animating");
    void tab.offsetWidth;
    tab.classList.add("is-animating");
    tab.addEventListener("animationend", () => tab.classList.remove("is-animating"), { once: true });
  }
  if (ev.target.closest('button[aria-label="Notifications"]')) {
    navigateTo("notifications");
    return;
  }
  const a = ev.target.closest("a[href]");
  if (a) {
    const href = a.getAttribute("href");
    if (href === "index.html") { ev.preventDefault(); navigateTo(null); return; }
    if (href === "explorer.html") { ev.preventDefault(); navigateTo("search"); return; }
    if (href === "mes-billets.html") { ev.preventDefault(); navigateTo("tickets"); return; }
    if (href === "invitations.html") { ev.preventDefault(); navigateTo(hasAuthenticatedSession ? "invite-design" : "signup"); return; }
    if (href === "compte.html") {
      ev.preventDefault();
      try {
        const result = await checkoutClient().auth.getSession();
        if (result.error) throw result.error;
        const session = result.data.session;
        const nextUser = session ? session.user : null;
        if ((currentAuthUser && currentAuthUser.id) !== (nextUser && nextUser.id)) {
          currentProfileData = null;
          profileLoadedForUser = null;
          profileLoadingForUser = null;
        }
        currentAuthUser = nextUser;
        hasAuthenticatedSession = Boolean(session);
        navigateTo(session ? "profile" : "signup");
      } catch (error) {
        toast(error.message || "Impossible de vérifier la session.");
      }
      return;
    }
    if (href === "organiser.html") { ev.preventDefault(); resetEventDraft(); navigateTo("create-event"); return; }
    const eventLink = href.match(/^evenement\.html\?id=([^&]+)/);
    if (eventLink) { ev.preventDefault(); navigateTo("event", eventLink[1]); return; }
    if (/\.html/.test(href) && !a.classList.contains("active")) { ev.preventDefault(); toast(); }
  }
  if (ev.target.closest("[data-go-home]")) { navigateTo(null); return; }
  if (ev.target.closest("[data-go-search]")) { navigateTo("search"); return; }
  if (ev.target.closest("[data-retry-events]")) {
    loadPublishedEvents();
    return;
  }
  if (ev.target.closest("[data-resend-confirmation]")) {
    await resendSignupConfirmation(ev.target.closest("[data-resend-confirmation]"));
    return;
  }
  if (ev.target.closest("[data-confirmation-back]")) {
    navigateTo("login");
    return;
  }
  if (ev.target.closest("[data-pick-profile-avatar]")) {
    const avatarInput = screenView.querySelector("#profile-avatar-file");
    if (avatarInput) avatarInput.click();
    return;
  }
  const removeMediaButton = ev.target.closest("[data-remove-media]");
  if (removeMediaButton) {
    const kind = removeMediaButton.dataset.removeMedia;
    setDraftImage(kind, null);
    if (kind === "cover") renderCreateEvent();
    else renderInviteDesign();
    return;
  }
  if (ev.target.closest("[data-toggle-password]")) {
    const button = ev.target.closest("[data-toggle-password]");
    const input = button.closest(".signup-field").querySelector("input");
    input.type = input.type === "password" ? "text" : "password";
    const isVisible = input.type === "text";
    button.setAttribute("aria-label", isVisible ? "Masquer le mot de passe" : "Afficher le mot de passe");
    button.setAttribute("aria-pressed", String(isVisible));
    return;
  }
  const socialButton = ev.target.closest("[data-social]");
  if (socialButton) {
    await startSocialSignIn(socialButton);
    return;
  }
  if (ev.target.closest("[data-login]")) { navigateTo("login"); return; }
  if (ev.target.closest("[data-signup]")) { navigateTo("signup"); return; }
  if (ev.target.closest("[data-password-reset]")) { navigateTo("password-reset"); return; }
  if (ev.target.closest("[data-open-admin-payouts]")) {
    navigateTo("admin-payouts");
    return;
  }
  const profileAction = ev.target.closest("[data-profile-action]");
  if (profileAction) {
    const action = profileAction.dataset.profileAction;
    if (action === "Mes événements") {
      navigateTo("my-events");
      return;
    }
    if (action === "Mes tickets") {
      navigateTo("tickets");
      return;
    }
    if (action === "Scan") {
      navigateTo("scan-access");
      return;
    }
    if (action === "Paramètres") {
      navigateTo("settings");
      return;
    }
    if (action === "À propos") {
      navigateTo("about");
      return;
    }
    if (action === "Assistance") {
      navigateTo("support");
      return;
    }
    if (action === "Déconnexion") {
      if (window.TIKETI_CONFIG && window.TIKETI_CONFIG.supabaseUrl && window.TIKETI_CONFIG.supabaseAnonKey && window.supabase) {
        try {
          const result = await checkoutClient().auth.signOut();
          if (result.error) throw result.error;
        } catch (error) {
          toast(error.message || "Impossible de fermer la session.");
          return;
        }
      }
      hasAuthenticatedSession = false;
      navigateTo("login");
      toast("Déconnexion effectuée.");
      return;
    }
    toast("Cette action n'est pas disponible pour le moment.");
    return;
  }
  if (ev.target.closest("[data-scan-access-back]")) {
    if (history.length > 1) history.back();
    else navigateTo("profile");
    return;
  }
  if (ev.target.closest("[data-scan-login]")) {
    const params = new URLSearchParams(location.search);
    const screen = params.get("screen");
    authReturnScreen = screen === "organizer-staff" ? "my-events" : ["staff-event", "ticket-scanner", "scan-history"].includes(screen) ? screen : "scan-access";
    authReturnId = screen === "organizer-staff" ? null : params.get("id");
    navigateTo("login");
    return;
  }
  const staffEventBack = ev.target.closest("[data-staff-event-back]");
  if (staffEventBack) {
    const screen = new URLSearchParams(location.search).get("screen");
    const eventId = new URLSearchParams(location.search).get("id");
    if (screen === "ticket-scanner" || screen === "scan-history") navigateTo("staff-event", eventId);
    else if (history.length > 1) history.back();
    else navigateTo("my-events");
    return;
  }
  const launchScannerButton = ev.target.closest("[data-launch-ticket-scanner]");
  if (launchScannerButton) {
    navigateTo("ticket-scanner", launchScannerButton.dataset.launchTicketScanner);
    return;
  }
  const scanHistoryButton = ev.target.closest("[data-open-scan-history]");
  if (scanHistoryButton) {
    scannerState.historyFilter = "all";
    navigateTo("scan-history", scanHistoryButton.dataset.openScanHistory);
    return;
  }
  const eventTrackingButton = ev.target.closest("[data-open-event-tracking]");
  if (eventTrackingButton) {
    navigateTo("event-tracking", eventTrackingButton.dataset.openEventTracking);
    return;
  }
  if (ev.target.closest("[data-admin-payout-back]")) {
    navigateTo("profile");
    return;
  }
  const createAdminPayoutButton = ev.target.closest("[data-create-event-payout]");
  if (createAdminPayoutButton) {
    createAdminPayout(createAdminPayoutButton.dataset.createEventPayout, createAdminPayoutButton);
    return;
  }
  const earningsTabButton = ev.target.closest("[data-event-earnings-tab]");
  if (earningsTabButton) {
    const eventId = earningsTabButton.dataset.eventId;
    const tab = earningsTabButton.dataset.eventEarningsTab;
    if (tab === "team") navigateTo("organizer-staff", eventId);
    else navigateTo(tab === "payouts" ? "payouts" : "event-tracking", eventId);
    return;
  }
  const payoutRow = ev.target.closest("[data-open-payout]");
  if (payoutRow) {
    navigateTo("payout-detail", payoutRow.dataset.openPayout);
    return;
  }
  if (ev.target.closest("[data-earnings-back]")) {
    const screen = new URLSearchParams(location.search).get("screen");
    const eventId = new URLSearchParams(location.search).get("id");
    if (screen === "payouts") navigateTo("event-tracking", eventId);
    else if (screen === "payout-detail" && payoutDetailState) navigateTo("payouts", payoutDetailState.payout.event_id);
    else navigateTo("my-events");
    return;
  }
  const confirmPayoutButton = ev.target.closest("[data-confirm-payout-received]");
  if (confirmPayoutButton) {
    const payoutId = new URLSearchParams(location.search).get("id");
    confirmPayoutButton.disabled = true;
    try {
      const result = await checkoutClient().rpc("confirm_event_payout_received", { p_payout_id: payoutId });
      if (result.error) throw result.error;
      renderPayoutDetail(payoutId);
      toast("Réception du versement confirmée.");
    } catch (error) {
      confirmPayoutButton.disabled = false;
      toast(error.message || "Impossible de confirmer la réception.");
    }
    return;
  }
  if (ev.target.closest("[data-download-payout]")) {
    downloadPayoutStatement();
    return;
  }
  const historyFilterButton = ev.target.closest("[data-history-filter]");
  if (historyFilterButton) {
    scannerState.historyFilter = historyFilterButton.dataset.historyFilter;
    renderScanHistory(new URLSearchParams(location.search).get("id"));
    return;
  }
  const manualEntryButton = ev.target.closest("[data-toggle-manual]");
  if (manualEntryButton) {
    const form = $("#manual-ticket-code-form");
    form.hidden = !form.hidden;
    manualEntryButton.textContent = form.hidden ? "Entrer le code du billet" : "Fermer la saisie du code";
    manualEntryButton.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) $("#manual-ticket-code").focus();
    return;
  }
  const flashlightButton = ev.target.closest("[data-toggle-flashlight]");
  if (flashlightButton) {
    await toggleScannerFlashlight(flashlightButton);
    return;
  }
  if (ev.target.closest("[data-restart-camera]")) {
    renderTicketScanner(new URLSearchParams(location.search).get("id"));
    return;
  }
  if (ev.target.closest("[data-next-scan]")) {
    scannerState.processing = false;
    scannerState.result = null;
    navigateTo("ticket-scanner", new URLSearchParams(location.search).get("id"));
    return;
  }
  const manageScanButton = ev.target.closest("[data-manage-scan]");
  if (manageScanButton) {
    navigateTo("organizer-staff", manageScanButton.dataset.manageScan);
    return;
  }
  const organizerScanButton = ev.target.closest("[data-open-organizer-scan]");
  if (organizerScanButton) {
    navigateTo("staff-event", organizerScanButton.dataset.openOrganizerScan);
    return;
  }
  const staffEventButton = ev.target.closest("[data-open-staff-event]");
  if (staffEventButton) {
    navigateTo("staff-event", staffEventButton.dataset.openStaffEvent);
    return;
  }
  const requestReviewButton = ev.target.closest("[data-review-scan-request]");
  if (requestReviewButton) {
    requestReviewButton.disabled = true;
    try {
      const client = checkoutClient();
      const result = await client.rpc("review_event_scan_request", {
        p_request_id: requestReviewButton.dataset.reviewScanRequest,
        p_approve: requestReviewButton.dataset.approve === "true"
      });
      if (result.error) throw result.error;
      await renderOrganizerStaff(new URLSearchParams(location.search).get("id"));
      toast(requestReviewButton.dataset.approve === "true" ? "Membre accepté." : "Demande refusée.");
    } catch (error) {
      requestReviewButton.disabled = false;
      toast(error.message || "Impossible de traiter cette demande.");
    }
    return;
  }
  const revokeMemberButton = ev.target.closest("[data-revoke-scan-member]");
  if (revokeMemberButton) {
    if (!window.confirm("Retirer cet accès au scan ?")) return;
    revokeMemberButton.disabled = true;
    try {
      const client = checkoutClient();
      const result = await client.rpc("revoke_event_scan_member", { p_member_id: revokeMemberButton.dataset.revokeScanMember });
      if (result.error) throw result.error;
      await renderOrganizerStaff(new URLSearchParams(location.search).get("id"));
      toast("Accès retiré.");
    } catch (error) {
      revokeMemberButton.disabled = false;
      toast(error.message || "Impossible de retirer ce membre.");
    }
    return;
  }
  const rotateScanCodeButton = ev.target.closest("[data-rotate-scan-code]");
  if (rotateScanCodeButton) {
    if (!window.confirm("Régénérer le code ? L’ancien code cessera immédiatement de fonctionner.")) return;
    rotateScanCodeButton.disabled = true;
    try {
      const client = checkoutClient();
      const result = await client.rpc("rotate_event_scan_code", { p_event_id: rotateScanCodeButton.dataset.rotateScanCode });
      if (result.error) throw result.error;
      generatedEventScanCode = result.data;
      generatedEventScanCodeId = rotateScanCodeButton.dataset.rotateScanCode;
      await renderOrganizerStaff(generatedEventScanCodeId);
      toast("Nouveau code généré. Il ne sera plus affiché après cette session.");
    } catch (error) {
      rotateScanCodeButton.disabled = false;
      toast(error.message || "Impossible de régénérer le code.");
    }
    return;
  }
  const cancelScanRequestButton = ev.target.closest("[data-cancel-scan-request]");
  if (cancelScanRequestButton) {
    cancelScanRequestButton.disabled = true;
    try {
      const client = checkoutClient();
      const result = await client.rpc("cancel_event_scan_request", { p_request_id: cancelScanRequestButton.dataset.cancelScanRequest });
      if (result.error) throw result.error;
      await renderScanAccess();
      toast("Demande annulée.");
    } catch (error) {
      cancelScanRequestButton.disabled = false;
      toast(error.message || "Impossible d’annuler la demande.");
    }
    return;
  }
  if (ev.target.closest("[data-event-type]")) {
    selectedEventType = ev.target.closest("[data-event-type]").dataset.eventType;
    renderCreateEvent();
    return;
  }
  if (ev.target.closest("[data-add-ticket-category]")) {
    eventDraft.ticketCategories.push({ name: "Nouvelle catégorie", price: "15" });
    renderCreateEvent();
    return;
  }
  if (ev.target.closest("[data-remove-ticket-category]")) {
    const index = Number(ev.target.closest("[data-remove-ticket-category]").dataset.removeTicketCategory);
    if (eventDraft.ticketCategories.length > 1) eventDraft.ticketCategories.splice(index, 1);
    renderCreateEvent();
    return;
  }
  if (ev.target.closest("[data-create-back]")) {
    if (createStep > 1) {
      createStep -= 1;
      renderCreateEvent();
    } else if (isEditingEvent) {
      resetEventDraft();
      navigateTo("my-events");
    } else {
      navigateTo(hasAuthenticatedSession ? "profile" : null);
    }
    return;
  }
  if (ev.target.closest("[data-create-next]")) {
    if (createStep === 2 && (!eventDraft.title.trim() || !eventDraft.date || !eventDraft.time || !eventDraft.venue.trim())) {
      toast("Complétez le nom, la date, l’heure et le lieu.");
      return;
    }
    if (!isEditingEvent && createStep === 3 && (!eventDraft.ticketCategories.length || eventDraft.ticketCategories.some((category) => !category.name.trim() || !Number.isInteger(Number(category.price)) || Number(category.price) < 1))) {
      toast("Chaque catégorie doit avoir un nom et un prix supérieur à 0.");
      return;
    }
    if (isEditingEvent && createStep === 3) {
      const saveButton = ev.target.closest("[data-create-next]");
      saveButton.disabled = true;
      try {
        const config = window.TIKETI_CONFIG;
        if (config && config.supabaseUrl && config.supabaseAnonKey && window.supabase) {
          const client = checkoutClient();
          const sessionResult = await client.auth.getSession();
          if (sessionResult.error) throw sessionResult.error;
          const user = sessionResult.data.session && sessionResult.data.session.user;
          if (!user) throw new Error("Connectez-vous pour enregistrer les modifications.");
          await persistEditedEvent(activeCreatedEventId, user.id);
        } else {
          const eventIndex = createdEvents.findIndex((event) => String(event.id) === String(activeCreatedEventId));
          if (eventIndex === -1) throw new Error("Cet événement n’est plus disponible.");
          createdEvents[eventIndex] = {
            ...createdEvents[eventIndex],
            type: selectedEventType,
            title: eventDraft.title.trim(),
            date: eventDraft.date,
            time: eventDraft.time,
            venue: eventDraft.venue.trim(),
            description: eventDraft.description.trim(),
            ticketCurrency: eventDraft.ticketCurrency,
            coverImagePath: eventDraft.coverImagePath,
            image: eventDraft.coverImagePreviewUrl,
            ticketCategories: eventDraft.ticketCategories.map((category) => ({ ...category }))
          };
        }
        resetEventDraft();
        navigateTo("my-events");
        toast("Les modifications de l’événement ont été enregistrées.");
      } catch (error) {
        saveButton.disabled = false;
        toast(error.message || "Impossible d’enregistrer les modifications.");
      }
      return;
    }
    if (createStep === 4) {
      const config = window.TIKETI_CONFIG;
      if (config && config.supabaseUrl && config.supabaseAnonKey && window.supabase) {
        if (typeof activeCreatedEventId === "string") {
          const client = checkoutClient();
          const sessionResult = await client.auth.getSession();
          if (sessionResult.error) {
            toast(sessionResult.error.message || "Impossible de vérifier votre session.");
            return;
          }
          if (sessionResult.data.session) {
            try {
              await persistEventMedia(activeCreatedEventId, sessionResult.data.session.user.id);
            } catch (error) {
              toast(`Événement publié, mais image non enregistrée : ${error.message}`);
              return;
            }
          }
          navigateTo("invite-design");
          return;
        }
        const publishButton = ev.target.closest("[data-create-next]");
        publishButton.disabled = true;
        try {
          const client = checkoutClient();
          const sessionResult = await client.auth.getSession();
          if (sessionResult.error) throw sessionResult.error;
          if (!sessionResult.data.session) {
            authReturnScreen = "create-event";
            navigateTo("login");
            toast("Connectez-vous pour publier un événement.");
            return;
          }
          const result = await client.rpc("create_event_with_scan_code", {
            p_title: eventDraft.title.trim(),
            p_event_type: selectedEventType,
            p_event_date: eventDraft.date,
            p_event_time: eventDraft.time,
            p_venue: eventDraft.venue.trim(),
            p_description: eventDraft.description.trim(),
            p_ticket_currency: eventDraft.ticketCurrency,
            p_ticket_categories: eventDraft.ticketCategories.map((category) => ({
              name: category.name.trim(),
              price: Number(category.price)
            }))
          });
          if (result.error) throw result.error;
          const created = Array.isArray(result.data) ? result.data[0] : result.data;
          if (!created || !created.event_id || !created.scan_code) {
            throw new Error("Le serveur n’a pas confirmé la création de l’événement et de son code.");
          }
          activeCreatedEventId = created.event_id;
          generatedEventScanCode = created.scan_code;
          generatedEventScanCodeId = created.event_id;
          await persistEventMedia(created.event_id, sessionResult.data.session.user.id);
          navigateTo("invite-design");
          return;
        } catch (error) {
          publishButton.disabled = false;
          toast(activeCreatedEventId
            ? `Événement publié, mais image non enregistrée : ${error.message}`
            : error.message || "Impossible de publier l’événement.");
          return;
        }
      }
      if (activeCreatedEventId === null) activeCreatedEventId = nextCreatedEventId++;
      const event = {
        id: activeCreatedEventId,
        type: selectedEventType,
        title: eventDraft.title.trim(),
        date: eventDraft.date,
        time: eventDraft.time,
        venue: eventDraft.venue.trim(),
        description: eventDraft.description.trim(),
        image: eventDraft.coverImagePreviewUrl,
        coverImagePath: eventDraft.coverImagePath,
        ticketCurrency: eventDraft.ticketCurrency,
        ticketCategories: eventDraft.ticketCategories.map((category) => ({ ...category }))
      };
      const existingEventIndex = createdEvents.findIndex((createdEvent) => createdEvent.id === activeCreatedEventId);
      if (existingEventIndex === -1) createdEvents.push(event);
      else createdEvents[existingEventIndex] = event;
      navigateTo("invite-design");
      return;
    }
    createStep += 1;
    renderCreateEvent();
    window.scrollTo(0, 0);
    return;
  }
  if (ev.target.closest("[data-invite-back]")) {
    createStep = 4;
    navigateTo("create-event");
    return;
  }
  if (ev.target.closest("[data-template-gallery-back]")) {
    createStep = 4;
    navigateTo("create-event");
    return;
  }
  if (ev.target.closest("[data-template-category]")) {
    const category = ev.target.closest("[data-template-category]").dataset.templateCategory;
    if (INVITATION_TEMPLATE_CATEGORIES.some((item) => item.value === category)) {
      invitationTemplateCategory = category;
      renderInvitationTemplateGallery();
    }
    return;
  }
  if (ev.target.closest("[data-template-retry]")) {
    invitationTemplatesLoadState = "idle";
    renderInvitationTemplateGallery();
    return;
  }
  if (ev.target.closest("[data-create-blank-template]")) {
    if (!invitationTemplatesOwnerId) {
      toast("Connectez-vous pour créer un modèle.");
      return;
    }
    createBlankInvitationTemplate();
    return;
  }
  if (ev.target.closest("[data-use-template]")) {
    const templateId = ev.target.closest("[data-use-template]").dataset.useTemplate;
    const template = invitationTemplates.find((item) => item.id === templateId);
    if (!template || (!template.public && template.cree_par !== invitationTemplatesOwnerId)) {
      toast("Ce modèle n’est plus disponible.");
      invitationTemplatesLoadState = "idle";
      renderInvitationTemplateGallery();
      return;
    }
    if (!template.elements.some((element) => element && element.type === "invite")) {
      toast("Ce modèle ne contient pas de zone pour le nom des invités.");
      return;
    }
    selectInvitationTemplate(template);
    renderInviteDesign();
    return;
  }
  if (ev.target.closest("[data-invite-templates]")) {
    selectedInvitationTemplate = null;
    invitationTemplateDraft = null;
    invitePaletteChanged = false;
    renderInvitationTemplateGallery();
    return;
  }
  if (ev.target.closest("[data-template-undo]")) {
    if (invitationUndoStack.length) {
      invitationRedoStack.push(captureInvitationEditorState());
      restoreInvitationEditorState(invitationUndoStack.pop());
    }
    return;
  }
  if (ev.target.closest("[data-template-redo]")) {
    if (invitationRedoStack.length) {
      invitationUndoStack.push(captureInvitationEditorState());
      restoreInvitationEditorState(invitationRedoStack.pop());
    }
    return;
  }
  const removeTemplateElement = ev.target.closest("[data-remove-template-element]");
  if (removeTemplateElement) {
    const index = Number(removeTemplateElement.dataset.removeTemplateElement);
    const element = invitationTemplateDraft.elements[index];
    if (element && element.type === "invite"
      && invitationTemplateDraft.elements.filter((item) => item && item.type === "invite").length <= 1) {
      toast("Gardez au moins une zone pour le nom des invités.");
      return;
    }
    recordInvitationEditorChange();
    invitationTemplateDraft.elements.splice(index, 1);
    renderInviteDesign();
    return;
  }
  if (ev.target.closest("[data-remove-template-background]")) {
    recordInvitationEditorChange();
    invitationTemplateDraft.image_fond = "";
    renderInviteDesign();
    return;
  }
  if (ev.target.closest("[data-invite-color]")) {
    invitePalette = ev.target.closest("[data-invite-color]").dataset.inviteColor;
    const colors = INVITE_PALETTES[invitePalette];
    if (!colors) return;
    recordInvitationEditorChange();
    invitePaletteChanged = true;
    invitationTemplateDraft.fond = colors[1];
    invitationTemplateDraft.couleur = colors[0];
    invitationTemplateDraft.elements = invitationTemplateDraft.elements.map((element) => {
      if (!element || typeof element !== "object") return element;
      if ((element.type === "texte" || element.type === "invite") && element.id !== "titre") {
        return { ...element, couleur: colors[0] };
      }
      return element;
    });
    renderInviteDesign();
    return;
  }
  if (ev.target.closest("[data-invite-save]")) {
    if (eventDraft.invitationImageChanged || eventDraft.invitationImageFile) {
      try {
        const sessionResult = await checkoutClient().auth.getSession();
        if (sessionResult.error) throw sessionResult.error;
        if (!sessionResult.data.session || typeof activeCreatedEventId !== "string") {
          throw new Error("Connectez-vous et publiez l’événement avant d’enregistrer sa photo.");
        }
        await persistEventMedia(activeCreatedEventId, sessionResult.data.session.user.id);
      } catch (error) {
        toast(error.message || "Impossible d’enregistrer la photo d’invitation.");
        return;
      }
    }
    guestFormOpen = false;
    navigateTo("guest-list");
    return;
  }
  if (ev.target.closest("[data-guests-back]")) {
    navigateTo("invite-design");
    return;
  }
  if (ev.target.closest("[data-add-guest]")) {
    guestFormOpen = !guestFormOpen;
    renderGuestList();
    return;
  }
  if (ev.target.closest("[data-import-contacts]")) {
    const contactPicker = navigator.contacts;
    if (!contactPicker || typeof contactPicker.select !== "function") {
      toast("La sélection de contacts n’est pas prise en charge par ce navigateur.");
      return;
    }
    const importButton = ev.target.closest("[data-import-contacts]");
    importButton.disabled = true;
    try {
      const contacts = await contactPicker.select(["name", "tel", "email"], { multiple: true });
      if (!contacts || !contacts.length) return;
      if (typeof activeCreatedEventId !== "string" || !activeCreatedEventId) {
        throw new Error("Enregistrez d’abord l’événement pour importer des invités.");
      }
      const firstValue = (value) => Array.isArray(value) ? value[0] : value;
      const existing = new Set(guests.flatMap((guest) => [
        guest.phone ? `tel:${guest.phone.replace(/\D/g, "")}` : "",
        guest.email ? `email:${guest.email.toLowerCase()}` : ""
      ]).filter(Boolean));
      const additions = [];
      contacts.forEach((contact) => {
        const name = firstValue(contact.name);
        const phone = firstValue(contact.tel);
        const email = firstValue(contact.email);
        const normalizedPhone = typeof phone === "string" ? phone.trim() : "";
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        if (typeof name !== "string" || !name.trim() || (!normalizedPhone && !normalizedEmail)) return;
        const keys = [
          normalizedPhone ? `tel:${normalizedPhone.replace(/\D/g, "")}` : "",
          normalizedEmail ? `email:${normalizedEmail}` : ""
        ].filter(Boolean);
        if (keys.some((key) => existing.has(key))) return;
        keys.forEach((key) => existing.add(key));
        additions.push({
          evenement_id: activeCreatedEventId,
          nom: name.trim(),
          whatsapp: normalizedPhone || null,
          email: normalizedEmail || null,
          places: 1
        });
      });
      if (!additions.length) {
        toast("Aucun nouveau contact avec un nom et un moyen de contact n’a été sélectionné.");
        return;
      }
      const result = await checkoutClient().from("invites_liste").insert(additions)
        .select("id,evenement_id,nom,whatsapp,email,places,statut_envoi,created_at");
      if (result.error) throw result.error;
      if (!Array.isArray(result.data) || result.data.length !== additions.length) {
        throw new Error("Tous les contacts sélectionnés n’ont pas été enregistrés.");
      }
      guests = [...guests, ...result.data.map(normalizeInvitationGuest)];
      invitationPdfFiles.clear();
      guestSendPendingConfirmation.clear();
      renderGuestList();
      toast(`${result.data.length} contact${result.data.length === 1 ? "" : "s"} ajouté${result.data.length === 1 ? "" : "s"}.`);
    } catch (error) {
      if (!error || error.name !== "AbortError") toast(error.message || "Impossible d’importer les contacts.");
    } finally {
      if (importButton.isConnected) importButton.disabled = false;
    }
    return;
  }
  if (ev.target.closest("[data-cancel-guest]")) {
    guestFormOpen = false;
    renderGuestList();
    return;
  }
  const removeGuest = ev.target.closest("[data-remove-guest]");
  if (removeGuest) {
    removeGuest.disabled = true;
    try {
      const result = await checkoutClient().from("invites_liste").delete()
        .eq("id", removeGuest.dataset.removeGuest)
        .eq("evenement_id", activeCreatedEventId)
        .select("id")
        .maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("Cet invité n’a pas pu être retiré.");
      guests = guests.filter((guest) => String(guest.id) !== removeGuest.dataset.removeGuest);
      invitationPdfFiles.clear();
      guestSendPendingConfirmation.clear();
      renderGuestList();
      toast("Invité retiré de la liste.");
    } catch (error) {
      removeGuest.disabled = false;
      toast(error.message || "Impossible de retirer cet invité.");
    }
    return;
  }
  if (ev.target.closest("[data-send-invites]")) {
    navigateTo("send-invitations");
    return;
  }
  if (ev.target.closest("[data-send-back]")) {
    navigateTo("guest-list");
    return;
  }
  if (ev.target.closest("[data-retry-guests]")) {
    guestListLoadState = "idle";
    renderGuestList();
    return;
  }
  if (ev.target.closest("[data-generate-invite-pdfs]")) {
    try {
      await generateGuestInvitationPdfs();
    } catch (error) {
      toast(error.message || "Impossible de générer les invitations.");
    }
    return;
  }
  const shareGuestButton = ev.target.closest("[data-share-guest]");
  if (shareGuestButton) {
    shareGuestButton.disabled = true;
    try {
      await shareGuestInvitation(shareGuestButton.dataset.guestId, shareGuestButton.dataset.shareGuest);
    } catch (error) {
      if (!error || error.name !== "AbortError") toast(error.message || "Impossible de partager ce PDF.");
      if (shareGuestButton.isConnected) shareGuestButton.disabled = false;
    }
    return;
  }
  const confirmGuestSent = ev.target.closest("[data-confirm-guest-sent]");
  if (confirmGuestSent) {
    confirmGuestSent.disabled = true;
    try {
      await updateGuestSendStatus(confirmGuestSent.dataset.confirmGuestSent);
      guestSendPendingConfirmation.delete(confirmGuestSent.dataset.confirmGuestSent);
      renderSendInvitations();
      toast("Statut d’envoi mis à jour.");
    } catch (error) {
      confirmGuestSent.disabled = false;
      toast(error.message || "Impossible de mettre à jour le statut.");
    }
    return;
  }
  if (ev.target.closest("[data-tracking-back]")) {
    navigateTo("send-invitations");
    return;
  }
  if (ev.target.closest("[data-notifications-back]")) {
    navigateTo(null);
    return;
  }
  if (ev.target.closest("[data-settings-back]")) {
    navigateTo(hasAuthenticatedSession ? "profile" : null);
    return;
  }
  if (ev.target.closest("[data-about-back]")) {
    navigateTo("profile");
    return;
  }
  if (ev.target.closest("[data-my-events-back]")) {
    navigateTo("profile");
    return;
  }
  const editMyEventButton = ev.target.closest("[data-edit-my-event]");
  if (editMyEventButton) {
    const event = createdEvents.find((item) => String(item.id) === editMyEventButton.dataset.editMyEvent);
    if (!event) {
      toast("Cet événement n’est plus disponible. Actualisez la page puis réessayez.");
      return;
    }
    beginEditingEvent(event);
    navigateTo("create-event");
    return;
  }
  if (ev.target.closest("[data-my-events-create]")) {
    resetEventDraft();
    navigateTo("create-event");
    return;
  }
  if (ev.target.closest("[data-my-invitations-back]")) {
    navigateTo("profile");
    return;
  }
  const invitationDecision = ev.target.closest("[data-invitation-decision]");
  if (invitationDecision) {
    toast("L'envoi de votre réponse n'est pas disponible pour le moment.");
    return;
  }
  if (ev.target.closest("[data-support-back]")) {
    navigateTo("profile");
    return;
  }
  if (ev.target.closest("[data-tickets-back]")) {
    const currentScreen = new URL(location.href).searchParams.get("screen");
    if (currentScreen === "tickets") {
      if (history.length > 1) {
        history.back();
      } else {
        navigateTo("");
      }
    } else {
      navigateTo("tickets");
    }
    return;
  }
  const ticketTarget = ev.target.closest("[data-ticket-detail]");
  if (ticketTarget) {
    navigateTo("ticket-detail", ticketTarget.dataset.ticketDetail);
    return;
  }
  const settingToggle = ev.target.closest("[data-settings-toggle]");
  if (settingToggle) {
    const key = settingToggle.dataset.settingsToggle;
    appSettings[key] = !appSettings[key];
    renderSettings();
    return;
  }
  if (ev.target.closest("[data-mark-notifications-read]")) {
    notifications.forEach((notification) => { notification.read = true; });
    renderNotifications();
    return;
  }
  const notificationFilterButton = ev.target.closest("[data-notification-filter]");
  if (notificationFilterButton) {
    notificationFilter = notificationFilterButton.dataset.notificationFilter;
    renderNotifications();
    return;
  }
  const notificationCard = ev.target.closest("[data-notification-id]");
  if (notificationCard) {
    const notification = notifications.find((item) => item.id === Number(notificationCard.dataset.notificationId));
    if (!notification) return;
    notification.read = true;
    updateNotificationDot();
    if (notificationCard.dataset.eventId) {
      navigateTo("event", notificationCard.dataset.eventId);
    } else {
      renderNotifications();
    }
    return;
  }
  const categoryButton = ev.target.closest("[data-search-category]");
  if (categoryButton) {
    searchCategory = categoryButton.dataset.searchCategory;
    document.querySelectorAll("[data-search-category]").forEach((button) => button.classList.toggle("selected", button === categoryButton));
    renderSearchResults();
    return;
  }
  if (ev.target.closest("[data-favorite]")) {
    const button = ev.target.closest("[data-favorite]");
    const active = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", active ? "Retirer des favoris" : "Ajouter aux favoris");
    return;
  }
  if (ev.target.closest("[data-ticket]")) {
    const button = ev.target.closest("[data-ticket]");
    selectedTicket = button.dataset.ticket;
    checkoutState.categoryId = button.dataset.categoryId || null;
    document.querySelectorAll("[data-ticket]").forEach((option) => {
      const selected = option === button;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
    const event = EV.find((item) => item.id === Number(new URLSearchParams(location.search).get("id")));
    if (event) $("[data-buy-ticket]").textContent = "Continuer vers ma commande";
    return;
  }
  if (ev.target.closest("[data-buy-ticket]")) {
    checkoutState.eventId = new URLSearchParams(location.search).get("id");
    const activeCategory = screenView.querySelector("[data-ticket][aria-pressed='true']");
    checkoutState.categoryId = activeCategory ? activeCategory.dataset.categoryId || null : null;
    checkoutState.categoryId = null;
    checkoutState.quantity = 1;
    checkoutState.order = null;
    checkoutState.payment = null;
    checkoutState.tickets = null;
    clearInterval(checkoutState.countdown);
    navigateTo("order", checkoutState.eventId);
    return;
  }
  if (ev.target.closest("[data-continue-payment]")) {
    navigateTo("payment", checkoutState.order && checkoutState.order.id);
    return;
  }
  if (ev.target.closest("[data-quantity]")) {
    checkoutState.quantity = Math.max(1, Math.min(10, checkoutState.quantity + Number(ev.target.closest("[data-quantity]").dataset.quantity)));
    const output = $("#checkout-quantity");
    if (output) output.value = String(checkoutState.quantity);
    return;
  }
  if (ev.target.closest("[data-payment-method]")) {
    const methodButton = ev.target.closest("[data-payment-method]");
    checkoutState.method = methodButton.dataset.paymentMethod;
    renderPayment();
    return;
  }
  if (ev.target.closest("[data-start-payment]")) {
    beginCheckoutPayment();
    return;
  }
  if (ev.target.closest("[data-resend-payment]")) {
    resendCheckoutPayment();
    return;
  }
  if (ev.target.closest("[data-change-phone]")) {
    navigateTo("payment", checkoutState.order && checkoutState.order.id);
    return;
  }
  if (ev.target.closest("[data-retry-payment]")) {
    navigateTo("payment", checkoutState.order && checkoutState.order.id);
    return;
  }
  if (ev.target.closest("[data-payment-back]")) {
    if (checkoutState.order) navigateTo("payment", checkoutState.order.id);
    else navigateTo("event", checkoutState.eventId);
    return;
  }
  if (ev.target.closest("[data-checkout-back]")) {
    navigateTo("event", checkoutState.eventId);
    return;
  }
  if (ev.target.closest("[data-view-paid-tickets]")) {
    loadPurchasedTickets().catch((error) => checkoutError(error.message));
    return;
  }
  if (ev.target.closest("[data-purchased-back]")) {
    navigateTo("tickets");
    return;
  }
  if (ev.target.closest("[data-payment-receipt]")) {
    const receipt = [
      "TIKETI — REÇU DE PAIEMENT",
      `Référence : ${checkoutState.payment && checkoutState.payment.reference || "[RÉFÉRENCE]"}`,
      `Mode : ${checkoutState.payment && checkoutState.payment.method || "[MODE]"}`,
      `Montant payé : ${serverMoney(checkoutState.order && checkoutState.order.total, checkoutState.order && checkoutState.order.currency)}`,
      `Événement : ${checkoutState.order && checkoutState.order.event_title || "[ÉVÉNEMENT]"}`,
      "Statut : Paiement confirmé"
    ].join("\n");
    const url = URL.createObjectURL(new Blob([receipt], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `tiketi-recu-${checkoutState.order && checkoutState.order.id || "paiement"}.txt`;
    link.click();
    URL.revokeObjectURL(url);
    return;
  }
  if (ev.target.closest("[data-share]")) {
    const eventId = new URLSearchParams(location.search).get("id");
    const event = EV.find((item) => String(item.id) === String(eventId));
    if (!event) return;
    try {
      const url = `${location.origin}${location.pathname}?screen=event&id=${encodeURIComponent(event.id)}`;
      await shareContent(`Événement - ${event.t}`, `${event.t}\n${event.d} · ${event.l}`, url, "Lien de l’événement copié.");
    } catch (error) {
      if (error.name !== "AbortError") toast(error.message || "Impossible de partager l’événement.");
    }
  }
});

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const ticket = ev.target.closest(".wallet-ticket[role=link]");
  if (!ticket || ev.target !== ticket) return;
  ev.preventDefault();
  navigateTo("ticket-detail", ticket.dataset.ticketDetail);
});

document.addEventListener("submit", async (ev) => {
  if (ev.target.matches("[data-template-save-form]")) {
    ev.preventDefault();
    await saveInvitationTemplate(ev.target);
    return;
  }
  if (ev.target.matches("[data-admin-payout-form]")) {
    ev.preventDefault();
    submitAdminPayoutForm(ev.target);
    return;
  }
  if (ev.target.id === "checkout-order-form") {
    ev.preventDefault();
    submitCheckoutOrder(ev.target);
    return;
  }
  if (ev.target.id === "scan-access-form") {
    ev.preventDefault();
    submitScanAccess(ev.target);
    return;
  }
  if (ev.target.matches("[data-signup-confirmation-form]")) {
    ev.preventDefault();
    verifySignupConfirmation(ev.target);
    return;
  }
  if (ev.target.id === "password-reset-form") {
    ev.preventDefault();
    requestPasswordReset(ev.target);
    return;
  }
  if (ev.target.id === "password-update-form") {
    ev.preventDefault();
    updateRecoveredPassword(ev.target);
    return;
  }
  if (ev.target.id === "manual-ticket-code-form") {
    ev.preventDefault();
    const code = ev.target.elements.namedItem("ticketCode").value.trim();
    if (!navigator.onLine) {
      setScannerStatus("Connexion Internet obligatoire. Le billet n’a pas été vérifié.", true);
      return;
    }
    handleScannedTicketCode(code);
    return;
  }
  if (ev.target.id === "signup-form") {
    ev.preventDefault();
    submitAuthForm(ev.target, true);
    return;
  }
  if (ev.target.id === "login-form") {
    ev.preventDefault();
    submitAuthForm(ev.target, false);
    return;
  }
  if (ev.target.id === "guest-form") {
    ev.preventDefault();
    const name = ev.target.elements.namedItem("guestName").value.trim();
    const phone = ev.target.elements.namedItem("guestPhone").value.trim();
    const email = ev.target.elements.namedItem("guestEmail").value.trim().toLowerCase();
    const places = Number(ev.target.elements.namedItem("guestPlaces").value);
    if (!name || (!phone && !email) || !Number.isInteger(places) || places < 1) {
      toast("Indiquez un nom, un contact WhatsApp ou e-mail et un nombre de places valide.");
      return;
    }
    const submitButton = ev.target.querySelector('[type="submit"]');
    submitButton.disabled = true;
    try {
      if (typeof activeCreatedEventId !== "string" || !activeCreatedEventId) {
        throw new Error("Enregistrez d’abord l’événement pour ajouter des invités.");
      }
      const result = await checkoutClient().from("invites_liste").insert({
        evenement_id: activeCreatedEventId,
        nom: name,
        whatsapp: phone || null,
        email: email || null,
        places
      }).select("id,evenement_id,nom,whatsapp,email,places,statut_envoi,created_at").single();
      if (result.error) throw result.error;
      if (!result.data || !result.data.id) throw new Error("L’invité a été enregistré sans identifiant valide.");
      guests = [...guests, normalizeInvitationGuest(result.data)];
      invitationPdfFiles.clear();
      guestSendPendingConfirmation.clear();
      guestFormOpen = false;
      renderGuestList();
      toast("Invité ajouté à la liste.");
    } catch (error) {
      submitButton.disabled = false;
      toast(error.message || "Impossible d’ajouter cet invité.");
    }
  }
});
document.addEventListener("input", (ev) => {
  updateInvitationTemplateField(ev.target);
  if (ev.target.id === "payment-phone") checkoutState.phone = ev.target.value;
  if (ev.target.id === "search-query") {
    searchText = ev.target.value;
    renderSearchResults();
  }
  if (ev.target.dataset.eventField) {
    const field = ev.target.dataset.eventField;
    if (eventDraft[field] !== ev.target.value) invalidateInvitationPdfFiles();
    eventDraft[field] = ev.target.value;
  }
  if (ev.target.dataset.ticketField) {
    const category = eventDraft.ticketCategories[Number(ev.target.dataset.ticketCategory)];
    if (category) category[ev.target.dataset.ticketField] = ev.target.value;
  }
  if (ev.target.dataset.inviteField === "names") {
    inviteNames = ev.target.value;
    const previewNames = $("[data-preview-names]");
    if (previewNames) previewNames.textContent = inviteNames || "Vos noms";
  }
  if (ev.target.dataset.inviteField === "message") {
    inviteMessage = ev.target.value;
    document.querySelectorAll("[data-preview-message]").forEach((preview) => {
      preview.textContent = inviteMessage;
    });
  }
});
document.addEventListener("change", async (ev) => {
  updateInvitationTemplateField(ev.target);
  if (ev.target.matches("[data-template-background-image], [data-template-image-index]")) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    ev.target.disabled = true;
    try {
      const path = await uploadInvitationTemplateImage(file);
      recordInvitationEditorChange();
      if (ev.target.matches("[data-template-background-image]")) {
        invitationTemplateDraft.image_fond = path;
      } else {
        const element = invitationTemplateDraft.elements[Number(ev.target.dataset.templateImageIndex)];
        if (!element || element.type !== "image") throw new Error("Cet élément image n’existe plus.");
        element.src = path;
      }
      renderInviteDesign();
      toast("Image du modèle mise à jour.");
    } catch (error) {
      if (ev.target.isConnected) {
        ev.target.value = "";
        ev.target.disabled = false;
      }
      toast(error.message || "Impossible de charger l’image du modèle.");
    }
    return;
  }
  if (ev.target.matches("[data-media-upload]")) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      validateImageFile(file);
      setDraftImage(ev.target.dataset.mediaUpload, file);
      if (ev.target.dataset.mediaUpload === "cover") renderCreateEvent();
      else renderInviteDesign();
    } catch (error) {
      ev.target.value = "";
      toast(error.message || "Image non valide.");
    }
    return;
  }
  if (ev.target.matches("[data-profile-avatar-file]")) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    ev.target.disabled = true;
    try {
      await saveProfileAvatar(file);
      renderProfileContent(currentAuthUser, currentProfileData);
      toast("Photo de profil mise à jour.");
    } catch (error) {
      console.error("Enregistrement de la photo de profil impossible.", error);
      toast(error.message || "Impossible d’enregistrer la photo de profil.");
      ev.target.value = "";
      ev.target.disabled = false;
    }
    return;
  }
  if (ev.target.matches("[data-ticket-currency]")) {
    eventDraft.ticketCurrency = ev.target.value;
    renderCreateEvent();
  }
  if (ev.target.dataset.settingSelect) {
    appSettings[ev.target.dataset.settingSelect] = ev.target.value;
    toast("Préférence mise à jour pour cette session.");
  }
});
window.addEventListener("popstate", renderRoute);
window.addEventListener("scroll", updateHomeHeader, { passive: true });
window.addEventListener("resize", updateHomeHeader);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

function updateOfflineBanner() {
  const banner = $("#offline-banner");
  if (!banner) return;
  banner.hidden = navigator.onLine;
  if (!navigator.onLine) {
    document.querySelectorAll(".tab").forEach((tab) => tab.setAttribute("aria-disabled", "true"));
  } else {
    document.querySelectorAll(".tab").forEach((tab) => tab.removeAttribute("aria-disabled"));
  }
}
window.addEventListener("offline", updateOfflineBanner);
window.addEventListener("online", updateOfflineBanner);
window.addEventListener("offline", handleScannerConnectivityChange);
window.addEventListener("online", handleScannerConnectivityChange);
updateOfflineBanner();
initializeAuthSession();
cats(); hero(0); rails(); renderRoute(); renderWelcome(); loadPublishedEvents();
updateHomeHeader();
setInterval(() => { if (FEAT.length > 1) hero((hi + 1) % FEAT.length); }, 5000);
