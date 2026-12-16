(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const CONFIG = window.BIBLIOTECA_CONFIG || {};
  const PROFILE = "BIBLIOTECA";
  const CANCELLATION_KEY_PREFIX = "biblioteca-cancel-key:";
  const NOTIFICATION_STORAGE_PREFIX = "biblioteca-notifications:";
  const NOTIFICATION_LIMIT = 50; const OFFLINE_QUEUE_KEY = "biblioteca-offline-requests-v1"; const OFFLINE_DATA_KEY = "biblioteca-offline-data-v1"; const USAGE_QUEUE_KEY_PREFIX = "biblioteca-usos:v1:"; const CLOSURE_QUEUE_KEY_PREFIX = "biblioteca-cierres:v1:"; const SUGGESTION_QUEUE_KEY = "biblioteca-sugerencias:v1"; const APP_VERSION = "Biblioteca 2026-12-16";
  const API_RESPONSE_TYPE = "biblioteca-api-response";
  const API_TIMEOUT_MS = 30000;
  const MEETING_BLOCK = 9;
  const BLOCKS = [
    ["08:00", "08:45"], ["08:45", "09:30"],
    ["09:50", "10:35"], ["10:35", "11:20"],
    ["11:40", "12:25"], ["12:25", "13:10"],
    ["13:55", "14:40"], ["14:40", "15:25"],
    ["15:30", "17:00"]
  ];
  const gate = $("#gate");
  const appShell = $("#app-shell");
  const blocksGrid = $("#blocks-grid");
  const state = {
    firstName: "",
    surname: "",
    name: "",
    selectedDate: "",
    selectedBlocks: [],
    blockCourses: {},
    syncingQueue: false, availabilityLoaded: false,
    availabilityError: false,
    calendarMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    occupied: [],
    reservations: [],
    usages: [], usageQueue: [], closureQueue: [], news: [], suggestions: [],
    catalogBooks: [], catalogLoans: [], catalogWaitlist: [], catalogAdminData: null,
    reportMonth: "",
    holidays: [],
    selectedRoom: false,
    refreshId: 0,
    availabilityId: 0,
    submitting: false,
    cancelKeys: {},
    notifications: [],
    notificationSnapshots: {},
    notificationSnapshotInitialized: false
  };
  let refreshTimer = null;
  const weekdays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

  function localDateString(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function localTimeString(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Santiago",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.hour}:${values.minute}`;
  }

  function formatDate(dateString) {
    return new Intl.DateTimeFormat("es-CL", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    }).format(new Date(`${dateString}T12:00:00`));
  }

  function offsetDateString(dateString, offset) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString || ""));
    if (!match) return "";
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offset));
    return [
      date.getUTCFullYear(),
      String(date.getUTCMonth() + 1).padStart(2, "0"),
      String(date.getUTCDate()).padStart(2, "0")
    ].join("-");
  }

  function notificationStorageKey() {
    return `${NOTIFICATION_STORAGE_PREFIX}${encodeURIComponent(state.name.trim().toLocaleLowerCase("es-CL"))}`;
  }

  function renderNotifications() {
    const list = $("#notifications-list");
    const empty = $("#notifications-empty");
    const unread = state.notifications.filter((notification) => !notification.read).length;
    const count = $("#notification-count");
    const toggle = $("#notification-toggle");

    count.textContent = unread > 99 ? "99+" : String(unread);
    count.hidden = unread === 0;
    toggle.setAttribute("aria-label", unread
      ? `Notificaciones, ${unread} sin leer`
      : "Notificaciones");
    empty.hidden = state.notifications.length > 0;
    list.replaceChildren();

    state.notifications.forEach((notification) => {
      const item = document.createElement("li");
      item.className = `notification-item${notification.read ? "" : " unread"}`;
      const title = document.createElement("h3");
      title.textContent = notification.title;
      const message = document.createElement("p");
      message.textContent = notification.message;
      const time = document.createElement("time");
      time.dateTime = notification.createdAt;
      const createdAt = new Date(notification.createdAt);
      time.textContent = Number.isNaN(createdAt.getTime())
        ? ""
        : new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short" }).format(createdAt);
      item.append(title, message, time);
      list.append(item);
    });
  }

  function loadNotificationStore() {
    state.notifications = [];
    state.notificationSnapshots = {};
    state.notificationSnapshotInitialized = false;
    try {
      const stored = window.localStorage.getItem(notificationStorageKey());
      if (!stored) {
        renderNotifications();
        return;
      }
      const parsed = JSON.parse(stored);
      if (!parsed || !Array.isArray(parsed.notifications)
        || !parsed.snapshots || typeof parsed.snapshots !== "object" || Array.isArray(parsed.snapshots)) {
        throw new Error("El formato guardado no es válido.");
      }
      state.notifications = parsed.notifications
        .filter((notification) => notification
          && typeof notification.id === "string"
          && typeof notification.title === "string"
          && typeof notification.message === "string"
          && typeof notification.createdAt === "string")
        .map((notification) => ({ ...notification, read: Boolean(notification.read) }))
        .slice(0, NOTIFICATION_LIMIT);
      state.notificationSnapshots = parsed.snapshots;
      state.notificationSnapshotInitialized = parsed.initialized === true;
    } catch (error) {
      console.error("No se pudieron cargar las notificaciones guardadas:", error);
    }
    renderNotifications();
  }

  function saveNotificationStore() {
    try {
      window.localStorage.setItem(notificationStorageKey(), JSON.stringify({
        notifications: state.notifications,
        snapshots: state.notificationSnapshots,
        initialized: state.notificationSnapshotInitialized
      }));
    } catch (error) {
      console.error("No se pudieron guardar las notificaciones:", error);
    }
  }

  function addNotification(notification) {
    if (state.notifications.some((item) => item.id === notification.id)) return;
    state.notifications.unshift({
      ...notification,
      createdAt: new Date().toISOString(),
      read: false
    });
    state.notifications = state.notifications.slice(0, NOTIFICATION_LIMIT);
  }

  function reservationSummary(reservation) {
    const block = blockDetails(reservation.b);
    const time = block ? `${block[0]}–${block[1]}` : `Bloque ${reservation.b}`;
    return `${reservation.curso || "Sala de Biblioteca"} · ${formatDate(reservation.f)} · ${time}`;
  }

  function reservationSnapshot(reservation) {
    return {
      status: canonicalStatus(reservation.est),
      details: JSON.stringify([
        String(reservation.f || ""),
        Number(reservation.b),
        String(reservation.curso || ""),
        String(reservation.asig || ""),
        Number(reservation.pcs)
      ]),
      response: String(reservation.respuesta || "")
    };
  }

  function syncReservationNotifications(reservations) {
    const today = localDateString();
    const previousSnapshots = state.notificationSnapshots;
    const snapshots = { ...previousSnapshots };

    reservations.forEach((reservation) => {
      const id = String(reservation.id || "");
      if (!id) return;

      const current = reservationSnapshot(reservation);
      const previous = previousSnapshots[id];
      if (state.notificationSnapshotInitialized && previous) {
        if (previous.status !== current.status) {
          const title = current.status === "Aprobada" ? "Reserva aprobada"
            : current.status === "Rechazada" ? "Reserva rechazada"
              : current.status === "Cancelada" ? "Reserva cancelada"
                : "Estado de reserva actualizado";
          const response = current.response ? `\n${current.response}` : "";
          addNotification({
            id: `status:${id}:${previous.status}:${current.status}:${current.response}`,
            type: "change",
            reservationId: id,
            title,
            message: `${reservationSummary(reservation)}.${response}`
          });
        } else if (previous.details !== current.details) {
          addNotification({
            id: `details:${id}:${current.details}`,
            type: "change",
            reservationId: id,
            title: "Reserva modificada",
            message: `Se actualizaron los datos de tu reserva: ${reservationSummary(reservation)}.`
          });
        } else if (previous.response !== current.response && current.response) {
          addNotification({
            id: `response:${id}:${current.response}`,
            type: "change",
            reservationId: id,
            title: "Nueva observación de tu reserva",
            message: current.response
          });
        }
      }
      snapshots[id] = current;

      state.notifications = state.notifications.filter((notification) =>
        notification.type !== "reminder"
        || notification.reservationId !== id
        || (current.status === "Aprobada" && notification.reservationDate === reservation.f));

      if (current.status !== "Aprobada" || !/^\d{4}-\d{2}-\d{2}$/.test(String(reservation.f || ""))) return;
      const summary = reservationSummary(reservation);
      if (today === offsetDateString(reservation.f, -1)) {
        addNotification({
          id: `reminder:${id}:day-before:${reservation.f}`,
          type: "reminder",
          reservationId: id,
          reservationDate: reservation.f,
          title: "Mañana tienes una reserva",
          message: `Prepárate para tu reserva: ${summary}.`
        });
      }
      if (today === reservation.f) {
        addNotification({
          id: `reminder:${id}:day-of:${reservation.f}`,
          type: "reminder",
          reservationId: id,
          reservationDate: reservation.f,
          title: "Hoy tienes una reserva",
          message: `Recuerda tu reserva de hoy: ${summary}.`
        });
      }
    });

    state.notificationSnapshots = snapshots;
    state.notificationSnapshotInitialized = true;
    saveNotificationStore();
    renderNotifications();
  }

  function markNotificationsAsRead() {
    state.notifications = state.notifications.map((notification) => ({ ...notification, read: true }));
    saveNotificationStore();
    renderNotifications();
  }

  function closeNotifications() {
    $("#notifications-panel").hidden = true;
    $("#notification-toggle").setAttribute("aria-expanded", "false");
  }

  function setMessage(element, text, kind = "") {
    element.textContent = text;
    element.className = `message ${kind}`;
  }

  function readOfflineJson(key, fallback) { try { const value = window.localStorage.getItem(key); return value ? JSON.parse(value) : fallback; } catch (error) { console.error("No se pudieron leer datos locales de la biblioteca:", error); return fallback; } } function readOfflineAppData() { return readOfflineJson(OFFLINE_DATA_KEY, null); } function readOfflineQueue() { const queue = readOfflineJson(OFFLINE_QUEUE_KEY, []); return Array.isArray(queue) ? queue : []; } function updateOfflineStatus() { const element = $("#offline-status"); if (!element) return; const count = readOfflineQueue().length; element.hidden = navigator.onLine && !count; element.textContent = !navigator.onLine ? `Sin conexión · ${count} solicitudes pendientes` : count ? `${count} solicitudes pendientes de envío` : ""; } function queueReservation(payload, block) { const queue = readOfflineQueue(); queue.push({ payload, block }); window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue)); if (navigator.serviceWorker && "SyncManager" in window) navigator.serviceWorker.ready.then((registration) => registration.sync.register("biblioteca-offline-queue")).catch((error) => console.error("No se pudo programar la sincronización offline:", error)); updateOfflineStatus(); } async function flushOfflineQueue() { if (!navigator.onLine || state.syncingQueue || !state.name) return; state.syncingQueue = true; try { const queue = readOfflineQueue(); while (queue.length && navigator.onLine) { const item = queue[0]; const result = await api(item.payload); if (!rememberCancellationKey(result.id, item.payload.clave)) console.error(`No se guardó la clave de cancelación para el bloque ${item.block}.`); queue.shift(); window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue)); updateOfflineStatus(); } if (!queue.length) await refreshApp(); } catch (error) { console.error("No se pudo enviar una solicitud offline; se reintentará:", error); } finally { state.syncingQueue = false; updateOfflineStatus(); } } function cacheOfflineAppData() { try { window.localStorage.setItem(OFFLINE_DATA_KEY, JSON.stringify({ ocupados: state.occupied, reservas: state.reservations, feriados: state.holidays })); } catch (error) { console.error("No se pudo guardar la disponibilidad local:", error); } } function setLoginError(text) {
    $("#login-error").textContent = text;
  }

  function errorMessage(code) {
    const messages = {
      nombre_requerido: "Ingresa tu nombre y apellido.",
      bloque_ocupado: "Ese bloque ya fue solicitado. Elige otro.",
      datos_invalidos: "Revisa la fecha, la actividad, la asignatura y la cantidad de personas.",
      plazo_5_dias: "Las solicitudes deben hacerse con al menos 5 días hábiles.",
      id_no_encontrado: "No se encontró esa reserva.",
      no_permitido: "No puedes modificar esta reserva.",
      estado_no_permitido: "Esta reserva ya no se puede cancelar.",
      base_datos_no_preparada: "La base de solicitudes aún no está preparada.",
      perfil_invalido: "La configuración de la sala no es válida.",
      libro_invalido: "No se pudo identificar el libro.",
      libro_no_encontrado: "Ese libro ya no está disponible en el catálogo.",
      solicitud_libro_existente: "Ya tienes una solicitud pendiente o un préstamo activo de este libro.",
      ya_en_lista_espera: "Ya estás en la lista de espera de este libro.",
      sin_ejemplares_disponibles: "No quedan ejemplares disponibles para aprobar esta solicitud.",
      fecha_devolucion_invalida: "Indica una fecha de devolución válida.",
      estado_no_pendiente: "La solicitud ya fue revisada.",
      prestamo_no_encontrado: "No se encontró ese préstamo.",
      prestamo_no_activo: "Ese préstamo ya no está activo.",
      datos_libro_invalidos: "Revisa el título y la cantidad de ejemplares.",
      ejemplares_menor_prestados: "La cantidad no puede ser menor que los ejemplares prestados.",
      clave_invalida: "La clave de encargado no es correcta.",
      clave_admin_no_configurada: "La administración no tiene una clave configurada."
    };
    return messages[code] || code || "No se pudo completar la solicitud.";
  }

  function isAppsScriptOrigin(origin) {
    try {
      const parsed = new URL(origin);
      const host = parsed.hostname;
      return parsed.protocol === "https:"
        && (host === "script.google.com"
          || host === "script.googleusercontent.com"
          || host.endsWith(".script.googleusercontent.com")
          || host.endsWith("-script.googleusercontent.com"));
    } catch (error) {
      return false;
    }
  }

  function sendApiRequest(payload) {
    return new Promise((resolve, reject) => {
      const requestId = window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const frame = document.createElement("iframe");
      frame.name = `biblioteca-api-${requestId}`;
      frame.title = "Respuesta de la API de Biblioteca";
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:absolute;width:1px;height:1px;left:-10000px;top:-10000px;border:0";

      const form = document.createElement("form");
      form.method = "POST";
      form.action = CONFIG.appsScriptUrl;
      form.target = frame.name;
      form.acceptCharset = "UTF-8";
      form.style.display = "none";

      const fields = {
        transport: "iframe",
        requestId,
        payload: JSON.stringify(payload)
      };
      Object.keys(fields).forEach((name) => {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = fields[name];
        form.append(input);
      });

      let timeoutId;
      let settled = false;
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        window.removeEventListener("message", onMessage);
        form.remove();
        frame.remove();
      };
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };
      const onMessage = (event) => {
        if (!isAppsScriptOrigin(event.origin)) return;
        const message = event.data;
        if (!message || message.type !== API_RESPONSE_TYPE || message.requestId !== requestId) return;
        if (!message.response || typeof message.response !== "object") {
          finish(reject, new Error("Apps Script respondió con un formato no válido."));
          return;
        }
        finish(resolve, message.response);
      };

      window.addEventListener("message", onMessage);
      timeoutId = window.setTimeout(
        () => finish(reject, new Error("Apps Script no respondió. Comprueba que esté desplegado con acceso «Cualquiera».")),
        API_TIMEOUT_MS
      );
      document.body.append(frame, form);
      try {
        form.submit();
      } catch (error) {
        finish(reject, new Error("No se pudo enviar la solicitud a Apps Script."));
      }
    });
  }

  async function api(payload) {
    if (!CONFIG.appsScriptUrl) throw new Error("Falta configurar la URL del Apps Script.");
    const data = await sendApiRequest(payload);
    if (!data || data.ok !== true) {
      const code = data && data.error;
      throw new Error(errorMessage(code));
    }
    return data;
  }

  function clearIdentity(message = "") {
    if (refreshTimer) window.clearInterval(refreshTimer);
    state.catalogAdminData = null;
    $("#catalog-admin").hidden = true;
    $("#catalog-admin-key").value = "";
    closeNotifications();
    state.notifications = [];
    state.notificationSnapshots = {};
    state.notificationSnapshotInitialized = false;
    state.firstName = "";
    state.surname = "";
    state.name = "";
    appShell.hidden = true;
    gate.hidden = false;
    $("#login-name").value = "";
    $("#login-surname").value = "";
    setLoginError(message);
  }

  function showApp(firstName, surname) {
    state.firstName = firstName;
    state.surname = surname;
    state.name = `${firstName} ${surname}`;
    loadNotificationStore();
    gate.hidden = true;
    appShell.hidden = false;
    $("#signed-name").textContent = state.name;
    $("#teacher-name").value = state.name;
    initializeApp();
  }

  function canonicalStatus(value) {
    const status = String(value || "").toUpperCase();
    if (status === "PENDIENTE") return "Pendiente";
    if (status === "APROBADA" || status === "ACEPTADA") return "Aprobada";
    if (status === "RECHAZADA") return "Rechazada";
    if (status === "CANCELADA") return "Cancelada";
    return status || "Ocupada";
  }

  function applyList(data) {
    state.occupied = Array.isArray(data.ocupados) ? data.ocupados : [];
    const reservations = Array.isArray(data.reservas)
      ? data.reservas.filter((reservation) =>
        String(reservation.perfil || "").toUpperCase() === PROFILE)
      : [];
    syncReservationNotifications(reservations);
    state.usages = Array.isArray(data.usos) ? data.usos : [];
    state.reservations = reservations;
    cargarNovedadesBiblioteca().then(renderNewsBiblioteca);
    state.holidays = Array.isArray(data.feriados) ? data.feriados : []; cacheOfflineAppData();
  }

  async function loadTeacherData(fromDate) {
    return api({
      action: "listar",
      nombre: state.firstName,
      apellido: state.surname,
      perfil: PROFILE,
      desde: fromDate
    });
  }

  function minimumBookingDate() {
    const date = new Date(`${localDateString()}T12:00:00`);
    let businessDays = 0;
    while (businessDays < 5) {
      date.setDate(date.getDate() + 1);
      const day = date.getDay();
      const dateString = localDateString(date);
      if (day !== 0 && day !== 6 && !state.holidays.includes(dateString)) businessDays += 1;
    }
    return localDateString(date);
  }

  function dayStatuses(dateString) {
    return [...new Set(state.occupied
      .filter((item) => item.f === dateString)
      .map((item) => canonicalStatus(item.est))
      .filter((status) => status === "Pendiente" || status === "Aprobada"))];
  }

  function renderCalendar() {
    const grid = $("#calendar-grid");
    grid.replaceChildren();
    const title = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric" })
      .format(state.calendarMonth);
    $("#calendar-heading").textContent = `Calendario · ${title}`;
    weekdays.forEach((day) => {
      const label = document.createElement("div");
      label.className = "weekday";
      label.setAttribute("role", "columnheader");
      label.textContent = day;
      grid.append(label);
    });

    const year = state.calendarMonth.getFullYear();
    const month = state.calendarMonth.getMonth();
    const firstOffset = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
    for (let index = 0; index < firstOffset; index += 1) {
      const empty = document.createElement("div");
      empty.className = "day empty";
      empty.setAttribute("role", "gridcell");
      grid.append(empty);
    }

    const earliest = minimumBookingDate();
    for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber += 1) {
      const dateString = `${monthKey}-${String(dayNumber).padStart(2, "0")}`;
      const date = new Date(`${dateString}T12:00:00`);
      const statuses = dayStatuses(dateString);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "day";
      button.setAttribute("role", "gridcell");
      button.setAttribute("aria-label", formatDate(dateString));
      button.textContent = String(dayNumber);
      button.disabled = dateString < earliest || date.getDay() === 0 || date.getDay() === 6
        || state.holidays.includes(dateString) || state.submitting;
      if (dateString === state.selectedDate) {
        button.classList.add("selected");
        button.setAttribute("aria-selected", "true");
      }
      if (dateString === localDateString()) button.classList.add("today");
      if (statuses.length) {
        const descriptions = [];
        if (statuses.includes("Aprobada")) descriptions.push("reserva aceptada");
        if (statuses.includes("Pendiente")) descriptions.push("solicitud pendiente");
        button.setAttribute("aria-label", `${formatDate(dateString)}: ${descriptions.join(", ")}`);
      }
      statuses.forEach((status) => {
        const dot = document.createElement("span");
        dot.className = `day-dot ${status === "Aprobada" ? "approved" : "pending"}`;
        dot.setAttribute("aria-label", status === "Aprobada" ? "Reserva aceptada" : "Solicitud pendiente");
        button.append(dot);
      });
      button.addEventListener("click", () => selectDate(dateString));
      grid.append(button);
    }
  }

  function setDateSummary() {
    $("#date-summary").textContent = state.selectedDate
      ? `Fecha seleccionada: ${formatDate(state.selectedDate)}`
      : "Selecciona un día disponible.";
  }

  function selectDate(dateString) {
    if (state.submitting) return;
    state.selectedDate = dateString;
    state.selectedBlocks = [];
    state.blockCourses = {};
    state.availabilityId += 1;
    state.availabilityLoaded = false;
    state.availabilityError = false;
    state.calendarMonth = new Date(`${dateString}T12:00:00`);
    state.calendarMonth.setDate(1);
    setDateSummary();
    renderSelectedBlockCourses();
    renderAvailability();
    refreshApp();
  }

  function changeMonth(offset) {
    if (state.submitting) return;
    state.calendarMonth.setMonth(state.calendarMonth.getMonth() + offset);
    if (state.selectedDate
        && (state.calendarMonth.getFullYear() !== Number(state.selectedDate.slice(0, 4))
          || state.calendarMonth.getMonth() !== Number(state.selectedDate.slice(5, 7)) - 1)) {
      state.selectedDate = "";
      state.selectedBlocks = [];
      state.blockCourses = {};
      state.availabilityId += 1;
      state.availabilityLoaded = false;
      state.availabilityError = false;
      setDateSummary();
      renderSelectedBlockCourses();
      renderAvailability();
    }
    refreshApp();
  }

  function showNoDateSelected() {
    state.selectedRoom = false;
    state.selectedBlocks = [];
    state.blockCourses = {};
    $("#submit-button").disabled = true;
    renderBlocks();
    renderSelectedBlockCourses();
    const message = document.createElement("p");
    message.className = "empty-state";
    message.textContent = "Selecciona una fecha para consultar los bloques disponibles.";
    $("#availability-card").replaceChildren(message);
    setMessage($("#availability-message"), "");
  }

  function blockDetails(blockNumber) {
    return BLOCKS[Number(blockNumber) - 1] || null;
  }

  function updateReservationFields() {
    const hasClasses = state.selectedBlocks.some((number) => number !== MEETING_BLOCK);
    const hasMeeting = state.selectedBlocks.includes(MEETING_BLOCK);
    $("#activity-heading").textContent = hasClasses && hasMeeting ? "Datos de las clases y reuniones"
      : hasMeeting ? "Datos de la reunión o taller"
        : hasClasses ? "Datos de la clase" : "Datos de la reserva";
    $("#students-label").textContent = hasClasses && hasMeeting ? "Cantidad aproximada de alumnos o participantes"
      : hasMeeting ? "Cantidad de participantes" : "Cantidad aproximada de alumnos";
    $("#subject-field").hidden = !hasClasses;
    $("#department").required = hasClasses;
    $("#oa-field").hidden = !hasClasses;
    $("#reason-label").textContent = hasClasses ? "Motivo de la reserva" : "Detalles adicionales (opcional)";
    $("#reason").placeholder = hasClasses ? "Describe brevemente la actividad" : "Agrega detalles si son necesarios";
    $("#reason").required = hasClasses;
  }

  function renderSelectedBlockCourses() {
    const field = $("#selected-courses-field");
    const list = $("#selected-courses-list");
    list.replaceChildren();
    field.hidden = !state.selectedBlocks.length;

    state.selectedBlocks.forEach((number) => {
      const block = blockDetails(number);
      if (!block) return;
      const entry = document.createElement("div");
      entry.className = "selected-course-field";
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.id = `course-block-${number}`;
      input.type = "text";
      input.maxLength = number === MEETING_BLOCK ? 120 : 12;
      input.required = true;
      input.autocomplete = "off";
      input.placeholder = number === MEETING_BLOCK ? "Ej. Reunión PIE" : "Ej. 2.º B";
      input.value = state.blockCourses[number] || "";
      label.htmlFor = input.id;
      label.textContent = number === MEETING_BLOCK
        ? `Bloque ${number} · Nombre de la reunión o taller`
        : `Bloque ${number} · Curso o grupo`;
      const time = document.createElement("span");
      time.className = "selected-course-time";
      time.textContent = `${block[0]}–${block[1]}`;
      input.addEventListener("input", () => {
        state.blockCourses[number] = input.value;
      });
      entry.append(label, time, input);
      list.append(entry);
    });

    updateReservationFields();
  }

  function renderBlocks() {
    blocksGrid.replaceChildren();
    const blocks = BLOCKS.map((hours, index) => {
      const number = index + 1;
      const reservation = state.occupied.find((item) =>
        item.f === state.selectedDate && Number(item.b) === number);
      return { hours, number, reservation, status: reservation ? canonicalStatus(reservation.est) : "Disponible" };
    });
    const available = blocks.filter((block) => !block.reservation);

    blocks.forEach(({ hours, number, reservation, status }) => {
      const button = document.createElement("button");
      button.type = "button";
      const selected = state.selectedBlocks.includes(number);
      button.className = `time-block${selected ? " selected" : ""}`;
      button.disabled = state.submitting || !state.selectedDate || !state.availabilityLoaded || Boolean(reservation);
      const purpose = number === MEETING_BLOCK ? ", reuniones y talleres" : "";
      button.setAttribute("aria-pressed", String(selected));
      button.setAttribute("aria-label", `Bloque ${number}, ${hours[0]} a ${hours[1]}${purpose}, ${!state.selectedDate ? "elige fecha" : state.availabilityError ? "disponibilidad sin confirmar" : !state.availabilityLoaded ? "consultando disponibilidad" : reservation ? status : selected ? "Disponible, seleccionado" : "Disponible"}`);
      const time = document.createElement("span");
      time.textContent = `Bloque ${number} · ${hours[0]}–${hours[1]}${number === MEETING_BLOCK ? " · Reuniones y talleres" : ""}`;
      const label = document.createElement("span");
      label.className = `block-status ${!state.selectedDate || !state.availabilityLoaded ? "" : reservation ? status === "Pendiente" ? "pending" : "unavailable" : "available"}`;
      label.textContent = !state.selectedDate ? "Elige fecha"
        : state.availabilityError ? "No confirmado"
        : !state.availabilityLoaded ? "Consultando"
        : status === "Pendiente" ? "Pendiente"
          : status === "Aprobada" ? "Ocupado" : reservation ? "No disponible" : "Disponible";
      button.append(time, label);
      button.addEventListener("click", () => {
        if (state.selectedBlocks.includes(number)) {
          state.selectedBlocks = state.selectedBlocks.filter((selectedBlock) => selectedBlock !== number);
        } else {
          state.selectedBlocks = [...state.selectedBlocks, number].sort((a, b) => a - b);
        }
        state.selectedRoom = false;
        renderBlocks();
        renderSelectedBlockCourses();
        renderAvailability();
        loadAvailability();
      });
      blocksGrid.append(button);
    });

    if (!available.length && state.selectedDate && state.availabilityLoaded) {
      state.selectedRoom = false;
      $("#submit-button").disabled = true;
    }
  }

  function renderAvailability(message = "") {
    const container = $("#availability-card");
    container.replaceChildren();
    const available = state.selectedBlocks.every((number) =>
      !state.occupied.some((item) => item.f === state.selectedDate && Number(item.b) === number));
    state.selectedRoom = state.selectedBlocks.length > 0
      && available
      && state.availabilityLoaded
      && !state.availabilityError;
    $("#submit-button").disabled = !state.selectedRoom;
    $("#selection-summary").textContent = state.selectedBlocks.length
      ? `${state.selectedBlocks.length} ${state.selectedBlocks.length === 1 ? "bloque seleccionado" : "bloques seleccionados"}. Asigna un curso a cada bloque.`
      : "Selecciona uno o varios bloques disponibles.";

    if (!state.selectedBlocks.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      const anyAvailable = BLOCKS.some((_, index) =>
        !state.occupied.some((item) => item.f === state.selectedDate && Number(item.b) === index + 1));
      empty.textContent = state.selectedDate && state.availabilityLoaded && !anyAvailable
        ? "No hay bloques disponibles para esta fecha."
        : "Selecciona uno o varios bloques para continuar.";
      container.append(empty);
      setMessage($("#availability-message"), message, message ? "error" : "");
      return;
    }

    const card = document.createElement("div");
    card.className = "availability-card";
    const name = document.createElement("span");
    name.className = "room-name";
    name.textContent = `Sala de Biblioteca · ${state.selectedBlocks.length} ${state.selectedBlocks.length === 1 ? "bloque" : "bloques"}`;
    const badge = document.createElement("span");
    badge.className = `badge ${state.selectedRoom ? "available" : "cancelled"}`;
    badge.textContent = state.selectedRoom ? "Disponible" : "No confirmado";
    card.append(name, badge);
    container.append(card);
    const selectedHours = state.selectedBlocks.map((number) => {
      const block = blockDetails(number);
      return `Bloque ${number} (${block[0]}–${block[1]})`;
    });
    setMessage($("#availability-message"), message || `${selectedHours.join(" · ")}. Se enviará una solicitud por bloque.`, message ? "error" : "");
  }

  async function loadAvailability() {
    const requestId = ++state.availabilityId;
    state.selectedRoom = false;
    $("#submit-button").disabled = true;
    const selectedDate = state.selectedDate;
    if (!selectedDate || !state.name || !state.availabilityLoaded) return; if (!navigator.onLine) { state.availabilityError = false; renderBlocks(); renderSelectedBlockCourses(); renderAvailability("Sin conexión: se usará la disponibilidad guardada. La solicitud quedará pendiente hasta volver a conectarse."); return; }
    try {
      const result = await api({
        action: "disponibilidad",
        perfil: PROFILE,
        desde: selectedDate,
        dias: 1
      });
      if (requestId !== state.availabilityId || state.selectedDate !== selectedDate) return;
      const previousForDate = state.occupied.filter((item) => item.f === selectedDate);
      const refreshedForDate = result.ocupados
        .filter((item) => item.f === selectedDate)
        .map((item) => {
          const previous = previousForDate.find((entry) => Number(entry.b) === Number(item.b));
          return previous ? { ...previous, ...item } : { ...item, est: "OCUPADA" };
        });
      state.occupied = [
        ...state.occupied.filter((item) => item.f !== selectedDate),
        ...refreshedForDate
      ];
      cacheOfflineAppData(); const blockedSelections = state.selectedBlocks.filter((number) =>
        refreshedForDate.some((item) => Number(item.b) === number));
      if (blockedSelections.length) {
        state.selectedBlocks = state.selectedBlocks.filter((number) => !blockedSelections.includes(number));
      }
      state.availabilityError = false;
      renderBlocks();
      renderSelectedBlockCourses();
      const warning = blockedSelections.length
        ? `${blockedSelections.map((number) => `El bloque ${number}`).join(" y ")} ya no está disponible y se quitó de la selección.`
        : "";
      renderAvailability(warning);
    } catch (error) {
      if (requestId !== state.availabilityId) return;
      state.availabilityError = true;
      renderBlocks();
      renderAvailability(error.message);
    }
  }

  function usageQueueKey(){return USAGE_QUEUE_KEY_PREFIX+encodeURIComponent(state.name.toLocaleLowerCase("es-CL"));}
  function closureQueueKey(){return CLOSURE_QUEUE_KEY_PREFIX+encodeURIComponent(state.name.toLocaleLowerCase("es-CL"));}
  function loadRegisterQueues(){try{state.usageQueue=JSON.parse(localStorage.getItem(usageQueueKey())||"[]")}catch(e){state.usageQueue=[]}try{state.closureQueue=JSON.parse(localStorage.getItem(closureQueueKey())||"[]")}catch(e){state.closureQueue=[]}}
  function saveRegisterQueues(){localStorage.setItem(usageQueueKey(),JSON.stringify(state.usageQueue));localStorage.setItem(closureQueueKey(),JSON.stringify(state.closureQueue))}
  function usageRecords(reservation){const id=String(reservation.id||"");return state.usages.filter(x=>String(x.solicitudId)===id).concat(state.usageQueue.filter(x=>String(x.solicitudId)===id))}
  async function synchronizeRegisterQueues(){if(!navigator.onLine||!state.name)return;for(const item of [...state.usageQueue]){try{await api({action:"uso",id:item.solicitudId,usoId:item.id,accion:item.accion,nombre:state.firstName,apellido:state.surname,perfil:PROFILE});state.usageQueue=state.usageQueue.filter(x=>x.id!==item.id);saveRegisterQueues()}catch(e){break}}for(const item of [...state.closureQueue]){try{await api({action:"cierre",id:item.solicitudId,estadoSala:item.estadoSala,observacion:item.observacion,nombre:state.firstName,apellido:state.surname,perfil:PROFILE});state.closureQueue=state.closureQueue.filter(x=>x.id!==item.id);saveRegisterQueues()}catch(e){break}}await refreshApp()}
  async function registrarUso(reservation,accion){const records=usageRecords(reservation),entrada=records.some(x=>x.accion==="entrada"),salida=records.some(x=>x.accion==="salida");if(accion==="entrada"&&entrada)return;if(accion==="salida"&&(!entrada||salida))return;const id=crypto.randomUUID?crypto.randomUUID():Date.now()+"-"+Math.random();state.usageQueue.push({id,solicitudId:String(reservation.id),accion,hora:localTimeString(),fechaHora:new Date().toISOString()});saveRegisterQueues();renderHistory();if(navigator.onLine)await synchronizeRegisterQueues()}
  async function registrarCierre(reservation){if(!window.confirm("¿Registrar el cierre de esta reserva?"))return;const estadoSala=window.confirm("¿La sala quedó ordenada y limpia? Selecciona Cancelar si requiere aseo/orden.")?"ordenada":"requiere_aseo";const observacion=window.prompt("Observaciones de la clase (opcional):","")||"";const item={id:String(reservation.id),solicitudId:String(reservation.id),estadoSala,observacion:observacion.trim().slice(0,500)};state.closureQueue=state.closureQueue.filter(x=>x.solicitudId!==item.solicitudId);state.closureQueue.push(item);saveRegisterQueues();renderHistory();if(navigator.onLine)await synchronizeRegisterQueues()}
  function reservasReporteBiblioteca(){const mes=$("#history-month").value||state.reportMonth;return state.reservations.filter(reservation=>!mes||String(reservation.f||"").startsWith(mes))}
  function generarCsvBiblioteca(){const reservas=reservasReporteBiblioteca();if(!reservas.length){setMessage($("#history-message"),"No hay registros para el mes seleccionado.","error");return}const rows=[["Fecha","Bloque","Curso/Actividad","Estado","Entrada","Salida","Cierre","Observaciones"]];reservas.forEach(r=>{const records=usageRecords(r),entrada=records.find(x=>x.accion==="entrada"),salida=records.find(x=>x.accion==="salida"),cierre=r.cierreDatos||{};rows.push([r.f,r.b,r.curso||r.asig||"",canonicalStatus(r.est),entrada?entrada.hora:"",salida?salida.hora:"",cierre.estadoSala==="requiere_aseo"?"Requiere aseo":cierre.estadoSala==="ordenada"?"Sala ordenada":"",cierre.observacion||""])});const csv="\ufeff"+rows.map(row=>row.map(value=>"\""+String(value??"").replace(/\"/g,"\"\"")+"\"").join(",")).join("\r\n"),blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`registro-sala-biblioteca-${$("#history-month").value||"completo"}.csv`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);setMessage($("#history-message"),"Archivo CSV descargado.","success")}
  function generarPdfBiblioteca(){const reservas=reservasReporteBiblioteca();if(!reservas.length){setMessage($("#history-message"),"No hay registros para el mes seleccionado.","error");return}const win=window.open("","_blank");if(!win){setMessage($("#history-message"),"Permite ventanas emergentes para descargar el PDF.","error");return}const rows=reservas.map(reservation=>{const records=usageRecords(reservation),entrada=records.find(x=>x.accion==="entrada"),salida=records.find(x=>x.accion==="salida"),cierre=reservation.cierreDatos||{};const estado=cierre.estadoSala==="requiere_aseo"?"Requiere aseo":cierre.estadoSala==="ordenada"?"Sala ordenada":"Sin cierre";return "<tr><td>"+formatDate(reservation.f)+"</td><td>"+(reservation.curso||"-")+"</td><td>"+canonicalStatus(reservation.est)+"</td><td>"+(entrada?entrada.hora:"Sin marcar")+"</td><td>"+(salida?salida.hora:"Sin marcar")+"</td><td>"+estado+"<br>"+(cierre.observacion||"-")+"</td></tr>"}).join("");win.document.write("<!doctype html><html><head><meta charset='utf-8'><title>Registro Sala de Biblioteca</title><style>body{font:12px Arial;margin:24px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #777;padding:7px;text-align:left}th{background:#f4dbe7}@page{size:A4 landscape;margin:12mm}@media print{body{margin:0}}</style></head><body><h1>Registro propio · Sala de Biblioteca</h1><p>Docente: "+state.name+" · Mes: "+($("#history-month").value||"completo")+" · Generado: "+new Date().toLocaleString("es-CL")+"</p><p>Elige 'Guardar como PDF' en el diálogo de impresión.</p><table><thead><tr><th>Fecha</th><th>Curso/Actividad</th><th>Estado</th><th>Entrada</th><th>Salida</th><th>Cierre y observaciones</th></tr></thead><tbody>"+rows+"</tbody></table></body></html>");win.document.close();win.focus();setTimeout(()=>win.print(),300)}
  async function cargarNovedadesBiblioteca(){try{const data=await api({action:'novedades',perfil:PROFILE,nombre:state.firstName,apellido:state.surname});state.news=Array.isArray(data.novedades)?data.novedades:[]}catch(e){state.news=[]}}
  function cargarSugerenciasBiblioteca(){try{state.suggestions=JSON.parse(localStorage.getItem(SUGGESTION_QUEUE_KEY)||'[]')||[]}catch(e){state.suggestions=[]}}
  function guardarSugerenciasBiblioteca(){try{localStorage.setItem(SUGGESTION_QUEUE_KEY,JSON.stringify(state.suggestions));return true}catch(e){return false}}
  async function sincronizarSugerenciasBiblioteca(){if(!navigator.onLine||!state.name||!state.suggestions.length)return;for(const item of [...state.suggestions]){try{await api({action:'sugerencia',mensaje:item.mensaje,nombre:state.firstName,apellido:state.surname,perfil:PROFILE});state.suggestions=state.suggestions.filter(x=>x.id!==item.id);guardarSugerenciasBiblioteca()}catch(e){break}}}
  async function enviarSugerenciaBiblioteca(){const input=$('#suggestion-text'),mensaje=input&&input.value.trim();if(!mensaje||mensaje.length<3){setMessage($('#news-message'),'Escribe una sugerencia antes de enviarla.','error');return}const item={id:crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random(),mensaje,fecha:new Date().toISOString()};if(navigator.onLine){try{await api({action:'sugerencia',mensaje,nombre:state.firstName,apellido:state.surname,perfil:PROFILE});input.value='';setMessage($('#news-message'),'Sugerencia enviada.','success');await cargarNovedadesBiblioteca();renderNewsBiblioteca();return}catch(e){setMessage($('#news-message'),e.message,'error');return}}state.suggestions.push(item);guardarSugerenciasBiblioteca();input.value='';setMessage($('#news-message'),'Sugerencia guardada offline. Se enviará al reconectar.','success')}
  function renderNewsBiblioteca(){const list=$('#news-list');if(!list)return;list.replaceChildren();if(!state.news.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='Aún no hay novedades publicadas.';list.append(empty)}else state.news.forEach(function(n){const card=document.createElement('article');card.className='reservation';const time=document.createElement('div');time.className='muted';time.textContent=n.fecha||'';const title=document.createElement('h4');title.textContent=n.titulo||'Actualización';const text=document.createElement('p');text.textContent=n.mensaje||'';card.append(time,title,text);list.append(card)})}
  function catalogIdentity(payload){return Object.assign({perfil:PROFILE,nombre:state.firstName,apellido:state.surname},payload||{})}
  function catalogCard(title,text){const card=document.createElement('article');card.className='reservation';const heading=document.createElement('h4');heading.textContent=title;const details=document.createElement('p');details.textContent=text;card.append(heading,details);return card}
  function renderCatalogBooks(){const list=$('#catalog-list');if(!list)return;list.replaceChildren();if(!state.catalogBooks.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No hay libros que coincidan con la búsqueda.';list.append(empty);return}state.catalogBooks.forEach(function(book){const card=catalogCard(book.titulo,`${book.autor||'Autor no indicado'} · ${book.categoria||'Sin categoría'} · ${book.disponibles} de ${book.ejemplares} disponibles`);if(book.isbn){const isbn=document.createElement('p');isbn.className='help';isbn.textContent=`ISBN: ${book.isbn}`;card.append(isbn)}const button=document.createElement('button');button.type='button';button.className='primary';button.textContent=Number(book.disponibles)>0?'Solicitar préstamo':'Anotarme en lista de espera';button.dataset.catalogRequest=String(book.id);card.append(button);list.append(card)})}
  function renderCatalogRequests(){const list=$('#catalog-my-requests');if(!list)return;list.replaceChildren();const entries=state.catalogLoans.map(function(loan){return{title:loan.titulo,text:`Préstamo: ${loan.estado}${loan.vence?` · Devolución: ${loan.vence}`:''}`}}).concat(state.catalogWaitlist.map(function(entry){return{title:entry.titulo,text:entry.estado==='Notificado'?'Hay disponibilidad. Solicita el préstamo desde el catálogo.':'En lista de espera.'}}));if(!entries.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No tienes solicitudes ni préstamos activos.';list.append(empty);return}entries.forEach(function(entry){list.append(catalogCard(entry.title,entry.text))})}
  async function loadCatalog(search){const message=$('#catalog-message');setMessage(message,'Actualizando catálogo…');try{const results=await Promise.all([api(catalogIdentity({action:'catalogo',buscar:search||''})),api(catalogIdentity({action:'catalogoMisSolicitudes'}))]);state.catalogBooks=Array.isArray(results[0].libros)?results[0].libros:[];state.catalogLoans=Array.isArray(results[1].prestamos)?results[1].prestamos:[];state.catalogWaitlist=Array.isArray(results[1].espera)?results[1].espera:[];renderCatalogBooks();renderCatalogRequests();setMessage(message,'Catálogo actualizado.','success')}catch(error){setMessage(message,error.message||'No se pudo cargar el catálogo.','error')}}
  function renderCatalogAdmin(){const data=state.catalogAdminData;if(!data)return;const books=$('#catalog-admin-books'),loans=$('#catalog-admin-loans'),waitlist=$('#catalog-admin-waitlist');[books,loans,waitlist].forEach(function(list){list.replaceChildren()});(data.libros||[]).forEach(function(book){const card=catalogCard(book.titulo,`${book.autor||'Autor no indicado'} · ${book.disponibles} disponibles de ${book.ejemplares}`);const edit=document.createElement('button');edit.type='button';edit.className='link-button';edit.textContent='Editar';edit.dataset.catalogEdit=String(book.id);card.append(edit);books.append(card)});if(!(data.libros||[]).length)books.append(catalogCard('Sin libros','Agrega el primer libro con el formulario.'));(data.prestamos||[]).forEach(function(loan){const card=catalogCard(`${loan.titulo} · ${loan.profesor_nombre}`,`Estado: ${loan.estado}${loan.vence?` · Vence: ${loan.vence}`:''}`);card.dataset.loanCard='true';card.dataset.loanId=String(loan.id);if(loan.estado==='Pendiente'){const due=document.createElement('input');due.type='date';due.setAttribute('aria-label',`Fecha de devolución para ${loan.titulo}`);due.value=offsetDateString(localDateString(),14);const approve=document.createElement('button');approve.type='button';approve.className='primary';approve.textContent='Aprobar préstamo';approve.dataset.loanState='Prestado';const reject=document.createElement('button');reject.type='button';reject.className='cancel';reject.textContent='Rechazar';reject.dataset.loanState='Rechazado';card.append(due,approve,reject)}else if(loan.estado==='Prestado'){const returned=document.createElement('button');returned.type='button';returned.className='primary';returned.textContent='Registrar devolución';returned.dataset.loanState='Devuelto';card.append(returned)}loans.append(card)});if(!(data.prestamos||[]).length)loans.append(catalogCard('Sin solicitudes','Todavía no hay solicitudes de préstamo.'));(data.espera||[]).forEach(function(entry){waitlist.append(catalogCard(`${entry.titulo} · ${entry.profesor_nombre}`,entry.estado==='Notificado'?'Aviso de disponibilidad enviado.':'En espera.'))});if(!(data.espera||[]).length)waitlist.append(catalogCard('Lista vacía','No hay personas esperando libros.'))}
  async function openCatalogAdmin(){const key=$('#catalog-admin-key').value;if(!key){setMessage($('#catalog-admin-message'),'Ingresa la clave de encargado.','error');return}setMessage($('#catalog-admin-message'),'Verificando acceso…');try{state.catalogAdminData=await api({action:'catalogoAdmin',clave:key});$('#catalog-admin').hidden=false;renderCatalogAdmin();setMessage($('#catalog-admin-message'),'Catálogo administrativo cargado.','success')}catch(error){$('#catalog-admin').hidden=true;state.catalogAdminData=null;setMessage($('#catalog-admin-message'),error.message||'No se pudo abrir la administración.','error')}}
  async function refreshCatalogAdmin(){const key=$('#catalog-admin-key').value;state.catalogAdminData=await api({action:'catalogoAdmin',clave:key});renderCatalogAdmin()}
  async function saveCatalogBook(event){event.preventDefault();const form=event.currentTarget;if(!form.reportValidity())return;setMessage($('#catalog-admin-message'),'Guardando libro…');try{await api({action:'guardarLibroCatalogo',clave:$('#catalog-admin-key').value,id:$('#catalog-book-id').value,titulo:$('#catalog-book-title').value,autor:$('#catalog-book-author').value,categoria:$('#catalog-book-category').value,isbn:$('#catalog-book-isbn').value,ejemplares:Number($('#catalog-book-copies').value)});form.reset();$('#catalog-book-id').value='';$('#catalog-book-copies').value='1';await refreshCatalogAdmin();await loadCatalog($('#catalog-search').value.trim());setMessage($('#catalog-admin-message'),'Libro guardado.','success')}catch(error){setMessage($('#catalog-admin-message'),error.message||'No se pudo guardar el libro.','error')}}
  async function handleCatalogAdminClick(event){const button=event.target.closest('button');if(!button)return;if(button.dataset.catalogEdit){const book=(state.catalogAdminData.libros||[]).find(function(item){return String(item.id)===button.dataset.catalogEdit});if(!book)return;$('#catalog-book-id').value=book.id;$('#catalog-book-title').value=book.titulo;$('#catalog-book-author').value=book.autor;$('#catalog-book-category').value=book.categoria;$('#catalog-book-isbn').value=book.isbn;$('#catalog-book-copies').value=book.ejemplares;return}if(!button.dataset.loanState)return;const card=button.closest('[data-loan-card]');if(!card)return;const payload={action:'estadoPrestamoCatalogo',clave:$('#catalog-admin-key').value,id:card.dataset.loanId,estado:button.dataset.loanState};if(payload.estado==='Prestado')payload.vence=card.querySelector('input[type="date"]').value;button.disabled=true;setMessage($('#catalog-admin-message'),'Actualizando solicitud…');try{await api(payload);await refreshCatalogAdmin();await loadCatalog($('#catalog-search').value.trim());setMessage($('#catalog-admin-message'),'Solicitud actualizada.','success')}catch(error){button.disabled=false;setMessage($('#catalog-admin-message'),error.message||'No se pudo actualizar la solicitud.','error')}}
  function renderHistory() {
    loadRegisterQueues();
    const container = $("#history-list");
    container.replaceChildren();
    const version=document.createElement("p");version.className="help";version.textContent=APP_VERSION;container.append(version);
    const syncButton=document.createElement("button");syncButton.type="button";syncButton.className="primary";syncButton.textContent="Sincronizar ahora";syncButton.addEventListener("click",()=>synchronizeRegisterQueues());container.append(syncButton);
    const monthLabel=document.createElement("label");monthLabel.className="field-label";monthLabel.htmlFor="history-month";monthLabel.textContent="Mes del informe";container.append(monthLabel);
    const monthInput=document.createElement("input");monthInput.type="month";monthInput.id="history-month";monthInput.value=state.reportMonth||localDateString().slice(0,7);state.reportMonth=monthInput.value;container.append(monthInput);
    const csvButton=document.createElement("button");csvButton.type="button";csvButton.className="cancel";csvButton.textContent="Descargar registro CSV";csvButton.addEventListener("click",generarCsvBiblioteca);container.append(csvButton);
    const pdfButton=document.createElement("button");pdfButton.type="button";pdfButton.className="primary";pdfButton.textContent="Descargar registro PDF";pdfButton.addEventListener("click",generarPdfBiblioteca);container.append(pdfButton);
    const reservations = [...state.reservations].sort((a, b) =>
      `${b.f}-${String(b.b).padStart(2, "0")}`.localeCompare(`${a.f}-${String(a.b).padStart(2, "0")}`));
    if (!reservations.length) {
      container.innerHTML = '<p class="empty-state">Aún no tienes solicitudes con este nombre.</p>';
      return;
    }

    reservations.forEach((reservation) => {
      const block = blockDetails(reservation.b);
      const isMeeting = Number(reservation.b) === MEETING_BLOCK;
      const status = canonicalStatus(reservation.est);
      const card = document.createElement("article");
      card.className = "reservation";
      const top = document.createElement("div");
      top.className = "reservation-top";
      const title = document.createElement("h4");
      title.textContent = "Sala de Biblioteca";
      const badge = document.createElement("span");
      badge.className = `badge ${status === "Pendiente" ? "pending"
        : status === "Aprobada" ? "approved"
          : status === "Rechazada" ? "rejected" : "cancelled"}`;
      badge.textContent = status === "Aprobada" ? "Aceptada" : status;
      top.append(title, badge);
      const details = document.createElement("p");
      details.textContent = `${reservation.nombre} · ${formatDate(reservation.f)} · ${block ? `${block[0]}–${block[1]}` : `Bloque ${reservation.b}`} · ${isMeeting ? "Actividad" : "Curso"}: ${reservation.curso} · ${reservation.pcs} ${isMeeting ? "participantes" : "alumnos"}`;
      card.append(top, details);
      const records=usageRecords(reservation),entrada=records.find(x=>x.accion==="entrada"),salida=records.find(x=>x.accion==="salida");
      if(status==="Aprobada"&&reservation.f===localDateString()){const usage=document.createElement("p");usage.textContent=`Entrada: ${entrada?entrada.hora:"Sin marcar"} · Salida: ${salida?salida.hora:"Sin marcar"}`;card.append(usage);if(!entrada){const button=document.createElement("button");button.type="button";button.className="primary";button.textContent="Registrar entrada · ahora";button.addEventListener("click",()=>registrarUso(reservation,"entrada"));card.append(button)}else if(!salida){const button=document.createElement("button");button.type="button";button.className="primary";button.textContent="Registrar salida · ahora";button.addEventListener("click",()=>registrarUso(reservation,"salida"));card.append(button)}}
      const pendingClosure=state.closureQueue.find(x=>String(x.solicitudId)===String(reservation.id));if(reservation.cierreDatos||pendingClosure){const data=reservation.cierreDatos||{};const closure=document.createElement("p");closure.className="admin-note";closure.textContent=pendingClosure?"Cierre guardado offline; pendiente de sincronización.":`Cierre sincronizado · ${data.estadoSala==="requiere_aseo"?"Requiere aseo":"Sala ordenada"}${data.observacion?` · ${data.observacion}`:""}`;card.append(closure)}else if(status==="Aprobada"){const button=document.createElement("button");button.type="button";button.className="cancel";button.textContent="Registrar cierre y observaciones";button.addEventListener("click",()=>registrarCierre(reservation));card.append(button)}
      if (reservation.respuesta) {
        const note = document.createElement("p");
        note.className = status === "Rechazada" ? "admin-note" : "";
        note.textContent = `${status === "Rechazada" ? "Motivo del rechazo: " : "Observación: "}${reservation.respuesta}`;
        card.append(note);
      }
      if (["Pendiente", "Aprobada"].includes(status) && canCancel(reservation, block)) {
        const clave = cancellationKey(reservation.id);
        if (!clave) {
          const note = document.createElement("p");
          note.className = "empty-state";
          note.textContent = "No se guardó la clave de cancelación para esta reserva. Contacta a administración.";
          card.append(note);
        } else {
          const cancel = document.createElement("button");
          cancel.type = "button";
          cancel.className = "cancel";
          cancel.textContent = "Cancelar reserva";
          cancel.addEventListener("click", () => cancelReservation(reservation.id, clave, cancel));
          const actions = document.createElement("p");
          actions.append(cancel);
          card.append(actions);
        }
      }
      container.append(card);
    });
  }

  function canCancel(reservation, block) {
    const today = localDateString();
    if (reservation.f > today) return true;
    if (reservation.f < today || !block) return false;
    const now = localTimeString();
    return now < block[0];
  }

  async function refreshApp() {
    if (!state.name) return;
    const requestId = ++state.refreshId;
    const monthStart = `${state.calendarMonth.getFullYear()}-${String(state.calendarMonth.getMonth() + 1).padStart(2, "0")}-01`;
    try {
      const cached = readOfflineAppData(); const data = !navigator.onLine && cached ? cached : await loadTeacherData(monthStart);
      if (requestId !== state.refreshId) return;
      applyList(data);
      state.availabilityLoaded = true;
      state.availabilityError = false;
      const earliest = minimumBookingDate();
      if (state.selectedDate && state.selectedDate < earliest) {
        state.selectedDate = earliest;
        state.selectedBlocks = [];
        state.blockCourses = {};
        state.calendarMonth = new Date(`${earliest}T12:00:00`);
        state.calendarMonth.setDate(1);
        setDateSummary();
        renderSelectedBlockCourses();
      }
      renderBlocks();
      renderCalendar();
      renderHistory();
      if (state.selectedDate) await loadAvailability();
      else showNoDateSelected();
      setMessage($("#history-message"), "");
    } catch (error) {
      if (requestId !== state.refreshId) return;
      state.availabilityLoaded = false;
      state.availabilityError = true;
      renderBlocks();
      renderAvailability(error.message);
      $("#submit-button").disabled = true;
      setMessage($("#history-message"), error.message, "error");
    }
  }

  function reservationKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function cancellationKey(id) {
    if (state.cancelKeys[id]) return state.cancelKeys[id];
    try {
      return window.localStorage.getItem(`${CANCELLATION_KEY_PREFIX}${id}`) || "";
    } catch (error) {
      console.error("No se pudo leer la clave de cancelación local:", error);
      return "";
    }
  }

  function rememberCancellationKey(id, clave) {
    state.cancelKeys[id] = clave;
    try {
      window.localStorage.setItem(`${CANCELLATION_KEY_PREFIX}${id}`, clave);
      return true;
    } catch (error) {
      console.error("No se pudo guardar la clave de cancelación local:", error);
      return false;
    }
  }

  async function cancelReservation(id, clave, button) {
    if (!window.confirm("¿Quieres cancelar esta reserva?")) return;
    button.disabled = true;
    try {
      await api({
        action: "cancelar",
        nombre: state.firstName,
        apellido: state.surname,
        perfil: PROFILE,
        id,
        clave
      });
      delete state.cancelKeys[id];
      try {
        window.localStorage.removeItem(`${CANCELLATION_KEY_PREFIX}${id}`);
      } catch (error) {
        console.error("No se pudo borrar la clave de cancelación local:", error);
      }
      await refreshApp();
      setMessage($("#history-message"), "Reserva cancelada.", "success");
    } catch (error) {
      button.disabled = false;
      setMessage($("#history-message"), error.message, "error");
    }
  }

  async function initializeApp() {
    if (refreshTimer) window.clearInterval(refreshTimer);
    state.selectedBlocks = [];
    state.blockCourses = {};
    state.selectedRoom = false;
    state.availabilityLoaded = false;
    state.availabilityError = false;
    state.selectedDate = minimumBookingDate();
    state.calendarMonth = new Date(`${state.selectedDate}T12:00:00`);
    state.calendarMonth.setDate(1);
    setDateSummary();
    $("#hours-help").textContent = "Lunes a viernes · bloques 1–8 para clases · bloque 9 (15:30–17:00) para reuniones y talleres · al menos 5 días hábiles de anticipación";
    renderCalendar();
    renderBlocks();
    renderSelectedBlockCourses();
    renderAvailability();
    try {
      const cached = readOfflineAppData(); const initial = !navigator.onLine && cached ? cached : await loadTeacherData(localDateString());
      applyList(initial);
      state.availabilityLoaded = true;
      state.availabilityError = false;
      state.selectedDate = minimumBookingDate();
      state.calendarMonth = new Date(`${state.selectedDate}T12:00:00`);
      state.calendarMonth.setDate(1);
      setDateSummary();
      renderBlocks();
      renderCalendar();
      renderHistory();
      loadCatalog($("#catalog-search").value.trim());
      await loadAvailability();
      setMessage($("#history-message"), "");
      flushOfflineQueue(); refreshTimer = window.setInterval(() => {
        if (!appShell.hidden && document.visibilityState === "visible") refreshApp();
      }, 30000);
    } catch (error) {
      state.availabilityLoaded = false;
      state.availabilityError = true;
      renderBlocks();
      setMessage($("#availability-message"), error.message, "error");
      setMessage($("#history-message"), error.message, "error");
    }
  }

  $("#previous-month").addEventListener("click", () => changeMonth(-1));
  $("#next-month").addEventListener("click", () => changeMonth(1));
  $("#refresh-history").addEventListener("click", refreshApp);
  $("#catalog-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    loadCatalog($("#catalog-search").value.trim());
  });
  $("#catalog-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-catalog-request]");
    if (!button) return;
    button.disabled = true;
    setMessage($("#catalog-message"), "Enviando solicitud…");
    try {
      const result = await api(catalogIdentity({ action: "solicitarLibro", libroId: button.dataset.catalogRequest }));
      setMessage($("#catalog-message"), result.mensaje || "Solicitud enviada.", "success");
      await loadCatalog($("#catalog-search").value.trim());
    } catch (error) {
      button.disabled = false;
      setMessage($("#catalog-message"), error.message || "No se pudo enviar la solicitud.", "error");
    }
  });
  $("#catalog-admin-open").addEventListener("click", openCatalogAdmin);
  $("#catalog-book-form").addEventListener("submit", saveCatalogBook);
  $("#catalog-book-reset").addEventListener("click", () => {
    $("#catalog-book-form").reset();
    $("#catalog-book-id").value = "";
    $("#catalog-book-copies").value = "1";
  });
  $("#catalog-admin").addEventListener("click", handleCatalogAdminClick);
  document.addEventListener("change", (event) => {
    if (event.target.id === "history-month" && /^\d{4}-\d{2}$/.test(event.target.value)) {
      state.reportMonth = event.target.value;
    }
  });
  $("#notification-toggle").addEventListener("click", () => {
    const panel = $("#notifications-panel");
    const opening = panel.hidden;
    panel.hidden = !opening;
    $("#notification-toggle").setAttribute("aria-expanded", String(opening));
  });
  $("#mark-notifications-read").addEventListener("click", markNotificationsAsRead);
  document.addEventListener("click", (event) => {
    if (!$("#notifications-panel").contains(event.target)
      && !$("#notification-toggle").contains(event.target)) closeNotifications();
  });
  const sendSuggestion=$('#send-suggestion');if(sendSuggestion)sendSuggestion.addEventListener('click',enviarSugerenciaBiblioteca);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeNotifications();
  });

  $("#request-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.selectedBlocks.length) {
      setMessage($("#form-message"), "Selecciona uno o varios bloques disponibles.", "error");
      return;
    }
    if (!state.selectedRoom) {
      setMessage($("#form-message"), "No se pudo confirmar la disponibilidad de los bloques. Vuelve a seleccionarlos.", "error");
      return;
    }
    if (!event.currentTarget.reportValidity()) return;

    const requestForm = event.currentTarget;
    const interactionControls = [
      ...requestForm.querySelectorAll("input, textarea, button, select"),
      $("#previous-month"),
      $("#next-month"),
      $("#refresh-history"),
      $("#logout-button"),
      ...$("#calendar-grid").querySelectorAll("button"),
      ...blocksGrid.querySelectorAll("button")
    ];
    const disabledStates = interactionControls.map((control) => ({
      control,
      disabled: control.disabled
    }));
    state.submitting = true;
    interactionControls.forEach((control) => {
      control.disabled = true;
    });
    const selectedBlocks = [...state.selectedBlocks];
    const motivo = $("#reason").value.trim();
    const oa = $("#oa").value.trim();
    const requerimientos = $("#requirements").value.trim();
    const successes = []; const queuedBlocks = [];
    const failures = [];
    const cancellationKeyFailures = [];

    for (let index = 0; index < selectedBlocks.length; index += 1) {
      const number = selectedBlocks[index];
      const isMeeting = number === MEETING_BLOCK;
      const clave = reservationKey();
      const observacion = [
        motivo ? `Motivo: ${motivo}` : "",
        !isMeeting && oa ? `OA a trabajar: ${oa}` : "",
        requerimientos ? `Requerimientos: ${requerimientos}` : ""
      ].filter(Boolean).join("\n").slice(0, 1000);
      setMessage($("#form-message"), `${navigator.onLine ? "Enviando" : "Guardando offline"} solicitud ${index + 1} de ${selectedBlocks.length}…`);
      try {
        const payload = {
          action: "crear",
          nombre: state.firstName,
          apellido: state.surname,
          clave,
          tipo: "RESERVA",
          perfil: PROFILE,
          fecha: state.selectedDate,
          bloque: number,
          curso: String(state.blockCourses[number] || "").trim(),
          asignatura: isMeeting ? "Reunión/Taller" : $("#department").value.trim(),
          pcs: Number($("#students").value),
          observacion,
          incidencias: [] }; if (!navigator.onLine) { queueReservation(payload, number); queuedBlocks.push(number); successes.push(number); continue; }
        const result = await api(payload);
        if (!rememberCancellationKey(result.id, clave)) cancellationKeyFailures.push(number);
        successes.push(number);
      } catch (error) {
        failures.push({ number, message: error.message });
      }
    }

    state.submitting = false;
    disabledStates.forEach(({ control, disabled }) => {
      control.disabled = disabled;
    });
    successes.forEach((number) => {
      delete state.blockCourses[number];
    });
    state.selectedBlocks = state.selectedBlocks.filter((number) => !successes.includes(number));
    if (!failures.length) {
      state.blockCourses = {};
      requestForm.reset();
    }
    renderBlocks();
    renderSelectedBlockCourses();
    renderAvailability();
    if (navigator.onLine) await refreshApp();

    const successMessage = successes.length
      ? `${queuedBlocks.length ? "Quedaron en cola offline" : "Se enviaron"} ${successes.length} ${successes.length === 1 ? "solicitud" : "solicitudes"} para los bloques ${successes.join(", ")}.`
      : "";
    const failureMessage = failures.length
      ? `No se enviaron: ${failures.map(({ number, message }) => `bloque ${number} (${message})`).join("; ")}.`
      : "";
    const cancellationKeyMessage = cancellationKeyFailures.length
      ? `No se guardó la clave de cancelación para los bloques ${cancellationKeyFailures.join(", ")}; contacta a administración si necesitas cancelarlos.`
      : "";
    setMessage(
      $("#form-message"),
      [successMessage, failureMessage, cancellationKeyMessage].filter(Boolean).join(" "),
      failures.length || cancellationKeyFailures.length ? "error" : "success"
    );
  });

  $("#logout-button").addEventListener("click", () => {
    clearIdentity();
    state.occupied = [];
    state.reservations = [];
    state.selectedBlocks = [];
    state.blockCourses = {};
    state.selectedRoom = false;
    $("#teacher-name").value = "";
    $("#request-form").reset();
    renderSelectedBlockCourses();
    renderBlocks();
  });

  $("#login-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const firstName = $("#login-name").value.trim().replace(/\s+/g, " ");
    const surname = $("#login-surname").value.trim().replace(/\s+/g, " ");
    if (!firstName || !surname) {
      setLoginError(errorMessage("nombre_requerido"));
      return;
    }
    setLoginError("");
    showApp(firstName, surname);
  });

  window.addEventListener("focus", () => {
    if (!appShell.hidden && state.name) refreshApp();
  });
  window.addEventListener("online", () => { updateOfflineStatus(); flushOfflineQueue(); loadRegisterQueues(); synchronizeRegisterQueues(); cargarSugerenciasBiblioteca(); sincronizarSugerenciasBiblioteca(); cargarNovedadesBiblioteca().then(renderNewsBiblioteca); }); window.addEventListener("offline", updateOfflineStatus); if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (event) => { if (event.data && event.data.type === "BIBLIOTECA_FLUSH_OFFLINE_QUEUE") flushOfflineQueue(); }); cargarSugerenciasBiblioteca();cargarNovedadesBiblioteca().then(renderNewsBiblioteca);
  updateOfflineStatus(); if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js")
        .catch((error) => console.error("No se pudo registrar la aplicación instalable:", error));
    });
  }
})();