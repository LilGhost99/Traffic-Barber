// Agendar cita: elige servicio, día (calendario) y hora → se crea la tarjeta (si no tiene),
// se aparta la hora en "ocupados" y se guarda la cita. Todo cae directo en el panel.
import { db, configurado, MESES, escapar, diaDe, horasCitaDe, horaBonita, durDe, aplicarServicios, sillaLibre, slotId, sillasDe, buscarTarjeta, crearTarjeta, aplicarEspecial, precioEspecial, textoEspecial } from "./firebase.js";
import { NEGOCIO } from "./firebase-config.js";
import { collection, addDoc, doc, getDoc, getDocs, serverTimestamp, writeBatch, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const CLAVE = "tb_tarjeta_id";
const params = new URLSearchParams(location.search);
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DIAS_C = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const pesos = (n) => "$" + Number(n).toLocaleString("es-MX");
const aMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const aHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const hora12 = (hhmm) => { const m = aMin(hhmm), h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
const pendiente = (v) => !v || /^\s*\[.*\]\s*$/.test(String(v));
const fechaISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const deISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fechaLarga = (s) => { const d = deISO(s); return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`; };
const valor = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value || "";

function leerId() { try { return localStorage.getItem(CLAVE); } catch { return null; } }
function guardarId(id) { try { localStorage.setItem(CLAVE, id); } catch {} }

let cliente = null;        // tarjeta con la que se agenda { id, nombre, telefono, sellos }
let otraPersona = false;   // "No soy yo": no se guarda la tarjeta nueva en este celular
let soloNombre = false;    // el barbero lo prende en el panel: deja apartar solo con el nombre (sin tarjeta)
let modo = "tarjeta";      // "tarjeta" = con sus datos y tarjeta de sellos · "nombre" = solo el nombre, sin tarjeta
let promo = "";            // título de la promo validada
let promoInfo = null;      // { titulo, tipo, valor, servicioId, dias } si la promo trae descuento
const DIAS_PROMO = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

// Precio con la promo aplicada. Devuelve { precio, normal, aplica, motivo }
function precioCon(s, fecha) {
  // Días con precio especial (ej. 24 y 31 de dic): ese precio y sin promos
  const esp = precioEspecial(NEGOCIO, s, fecha);
  if (esp) return { precio: esp, normal: esp, aplica: false, motivo: promo ? "Ese día hay precio especial y no aplican promos." : "" };
  const normal = s.conCita;
  const p = promoInfo;
  if (!promo || !p || !p.tipo || !(Number(p.valor) > 0)) return { precio: normal, normal, aplica: false, motivo: "" };
  if (p.servicioId && p.servicioId !== s.id) {
    const sv = NEGOCIO.servicios.find((x) => x.id === p.servicioId);
    return { precio: normal, normal, aplica: false, motivo: `La promo es solo para ${sv ? sv.nombre : "otro servicio"}.` };
  }
  if (p.dias && p.dias.length && fecha && !p.dias.includes(deISO(fecha).getDay())) {
    return { precio: normal, normal, aplica: false, motivo: `La promo solo aplica ${p.dias.map((d) => DIAS_PROMO[d]).join(", ")}.` };
  }
  const v = Number(p.valor);
  const precio = p.tipo === "porcentaje" ? Math.round(normal * (1 - Math.min(v, 100) / 100)) : Math.min(v, normal);
  return { precio, normal, aplica: precio < normal, motivo: "" };
}

// ---------- Servicios ----------
function pintarServicios() {
  const pre = valor("servicio") || params.get("servicio"), dia = valor("dia");
  $("opServicios").innerHTML = NEGOCIO.servicios.filter((s) => !s.soloCaja).map((s) => {
    const esp = precioEspecial(NEGOCIO, s, dia);   // ya eligió un día con precio especial
    return `
    <label class="opcion"><input type="radio" name="servicio" value="${escapar(s.id)}"${s.id === pre ? " checked" : ""}>
      <span class="o-cuerpo"><span class="o-nombre">${escapar(s.nombre)}${!esp && s.sinCita !== s.conCita ? `<small>Sin cita ${pesos(s.sinCita)}</small>` : ""}</span>
      <span class="o-precio">${s.desde && !esp ? "<small>desde</small>" : ""}${pesos(esp || s.conCita)}</span></span></label>`;
  }).join("");
  // Aviso de los días con precio especial
  const t = textoEspecial(NEGOCIO, fechaISO(new Date()));
  let nota = $("notaEspecial");
  if (!nota) { nota = document.createElement("p"); nota.id = "notaEspecial"; nota.className = "nota-especial"; $("opServicios").before(nota); }
  nota.textContent = t ? "📅 Precio especial · " + t : "";
  nota.classList.toggle("hidden", !t);
}

// ---------- Barberos (solo si hay más de uno) ----------
function pintarBarberos() {
  const lista = NEGOCIO.barberos.filter((b) => !pendiente(b.nombre));
  if (lista.length < 2) return;
  const pre = params.get("barbero");
  $("pasoBarbero").classList.remove("hidden");
  $("opBarberos").innerHTML =
    `<label class="opcion"><input type="radio" name="barbero" value=""${pre ? "" : " checked"}><span class="o-cuerpo"><b>Cualquiera</b><span>el que esté libre</span></span></label>` +
    lista.map((b) => `<label class="opcion"><input type="radio" name="barbero" value="${escapar(b.nombre)}"${b.nombre === pre ? " checked" : ""}>
      <span class="o-cuerpo"><b>${escapar(b.nombre.split(" ")[0])}</b><span>${escapar(b.rol || "Barbero")}</span></span></label>`).join("");
  document.querySelectorAll("[data-num]").forEach((el, i) => { el.textContent = i + 3; });
}

// ---------- Días (calendario) y horas ----------
const horaCorta = horaBonita;
let sillas = sillasDe(NEGOCIO, null);   // cuántas citas caben a la misma hora (el barbero lo cambia en el panel)
// Horas ya apartadas de ese día
const tomadasDe = (fecha) => [...ocupados.values()].filter((o) => o.fecha === fecha);
const durActual = () => valor("servicio") ? durDe(NEGOCIO, valor("servicio")) : NEGOCIO.citas.cadaMinutos;
const estaOcupada = (fecha, h) => !sillaLibre(h, tomadasDe(fecha), durActual(), sillas);
let ocupados = new Map();   // id → { fecha, hora, min, silla, todas }

let agenda = null;          // horario que pone el barbero desde el panel (config/agenda)
function horasDe(fecha) {
  const lista = horasCitaDe(diaDe(agenda, NEGOCIO, fecha), NEGOCIO.citas.cadaMinutos, durActual()).map(aMin);
  const hoy = new Date();
  if (fecha === fechaISO(hoy)) {
    const ahora = hoy.getHours() * 60 + hoy.getMinutes() + 30;   // al menos 30 min de anticipación
    return lista.filter((m) => m > ahora).map(aHHMM);
  }
  return lista.map(aHHMM);
}
const libresDe = (fecha) => horasDe(fecha).filter((h) => !estaOcupada(fecha, h));

const hoy0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
function limite() { const d = hoy0(); d.setDate(d.getDate() + NEGOCIO.citas.diasAdelante - 1); return d; }
let mesVista = (() => { const d = hoy0(); return new Date(d.getFullYear(), d.getMonth(), 1); })();

function pintarDias() {
  const hoy = hoy0(), fin = limite();
  const sel = valor("dia");
  const y = mesVista.getFullYear(), mes = mesVista.getMonth();
  const primero = new Date(y, mes, 1), diasMes = new Date(y, mes + 1, 0).getDate();
  const hueco = (primero.getDay() + 6) % 7;   // semana empieza en lunes
  let celdas = "";
  for (let i = 0; i < hueco; i++) celdas += `<span class="cal-v" aria-hidden="true"></span>`;
  for (let n = 1; n <= diasMes; n++) {
    const d = new Date(y, mes, n), f = fechaISO(d);
    const cerrado = !diaDe(agenda, NEGOCIO, f).abierto;
    const fuera = d < hoy || d > fin;
    const lleno = !cerrado && !fuera && !libresDe(f).length;   // también cuando hoy ya no quedan horas
    const off = cerrado || fuera || lleno;
    const etiqueta = `${DIAS[d.getDay()]} ${n} de ${MESES[mes]}${cerrado ? ", cerrado" : lleno ? ", lleno" : fuera ? ", no disponible" : ""}`;
    celdas += `<label class="cal-d${off ? " off" : ""}${lleno ? " lleno" : ""}${f === fechaISO(hoy) ? " hoy" : ""}">
      <input type="radio" name="dia" value="${f}"${off ? " disabled" : ""}${f === sel && !off ? " checked" : ""} aria-label="${etiqueta}">
      <span>${n}</span></label>`;
  }
  const mesMin = new Date(hoy.getFullYear(), hoy.getMonth(), 1), mesMax = new Date(fin.getFullYear(), fin.getMonth(), 1);
  $("opDias").innerHTML = `
    <div class="cal-head">
      <button type="button" class="cal-nav" data-mes="-1" aria-label="Mes anterior"${mesVista <= mesMin ? " disabled" : ""}>‹</button>
      <b>${MESES[mes]} ${y}</b>
      <button type="button" class="cal-nav" data-mes="1" aria-label="Mes siguiente"${mesVista >= mesMax ? " disabled" : ""}>›</button>
    </div>
    <div class="cal-sem" aria-hidden="true"><span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
    <div class="cal-grid">${celdas}</div>
    <p class="cal-ley"><span class="pt hoy"></span>Hoy <span class="pt lleno"></span>Lleno <span class="pt cerr"></span>Cerrado</p>`;
  // Si el día elegido se llenó, se quita
  if (sel && !libresDe(sel).length) { $("opHoras").innerHTML = `<p class="muted">Ese día ya se llenó. Elige otro.</p>`; resumen(); }
}

$("opDias").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mes]");
  if (!b || b.disabled) return;
  mesVista = new Date(mesVista.getFullYear(), mesVista.getMonth() + Number(b.dataset.mes), 1);
  pintarDias();
});

function pintarHoras() {
  const fecha = valor("dia");
  if (!fecha) { $("opHoras").innerHTML = `<p class="muted">Primero elige el día en el calendario.</p>`; return; }
  const antes = valor("hora");
  const horas = horasDe(fecha);
  $("opHoras").innerHTML = horas.length
    ? horas.map((h) => {
        const ocup = estaOcupada(fecha, h);
        return `<label class="opcion${ocup ? " ocupada" : ""}"><input type="radio" name="hora" value="${h}"${ocup ? " disabled" : ""}${h === antes && !ocup ? " checked" : ""}>` +
          `<span class="o-cuerpo">${horaCorta(h)}${ocup ? "<small>Ocupada</small>" : ""}</span></label>`;
      }).join("")
    : `<p class="muted">Ya no hay horarios para este día. Elige otro.</p>`;
}

// Horas ocupadas en vivo (solo día y hora, sin datos de nadie)
function escucharOcupados() {
  const q = query(collection(db, "ocupados"), where("fecha", ">=", fechaISO(hoy0())), where("fecha", "<=", fechaISO(limite())));
  onSnapshot(q, (snap) => {
    ocupados = new Map(snap.docs.map((d) => { const o = d.data(); return [d.id, { fecha: o.fecha, hora: o.hora, min: o.min || 60, silla: o.silla || 1, todas: !!o.bloqueo }]; }));
    pintarDias(); pintarHoras(); resumen();
  }, (ex) => console.error(ex));
  onSnapshot(doc(db, "config", "agenda"), (snap) => {
    agenda = snap.exists() ? snap.data() : null;
    pintarDias(); pintarHoras(); resumen();
  }, (ex) => console.error(ex));
  // Precios y servicios que el barbero cambia en el panel
  onSnapshot(doc(db, "config", "servicios"), (snap) => {
    const d = snap.exists() ? snap.data() : null;
    soloNombre = !!(d && d.soloNombre);
    if (!soloNombre) modo = "tarjeta";
    pintarModo();
    const antes = sillas; sillas = sillasDe(NEGOCIO, d);
    aplicarEspecial(NEGOCIO, d);
    aplicarServicios(NEGOCIO, d); pintarServicios();
    if (antes !== sillas || d) { pintarDias(); pintarHoras(); resumen(); }
  }, (ex) => console.error(ex));
}

// ---------- Con tarjeta o solo el nombre ----------
function pintarModo() {
  $("modoDatos").classList.toggle("hidden", !soloNombre);
  $("modoDatos").querySelectorAll("[data-modo]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.modo === modo)));
  $("camposTarjeta").classList.toggle("hidden", modo === "nombre");
  $("txtModo").innerHTML = modo === "nombre"
    ? "Apartas solo con tu nombre. <b style=\"color:var(--text)\">Sin tarjeta no juntas sellos ni premios.</b>"
    : "Con tus datos te creamos tu <b style=\"color:var(--text)\">tarjeta de sellos gratis</b> y aquí se te sella cada visita.";
}
$("modoDatos").addEventListener("click", (e) => {
  const b = e.target.closest("[data-modo]");
  if (!b) return;
  modo = b.dataset.modo; pintarModo(); quitarFalta();
});

// ---------- ¿Ya tiene tarjeta en este celular? ----------
function mostrarNuevos() {
  $("yaTengo").classList.add("hidden");
  $("datosNuevos").classList.remove("hidden");
}

async function cargarCliente() {
  const id = leerId();
  if (!id || !configurado) return mostrarNuevos();
  try {
    let s = await getDoc(doc(db, "clientes", id));
    let cid = id;
    if (s.exists() && s.data().unidoA) { cid = s.data().unidoA; guardarId(cid); s = await getDoc(doc(db, "clientes", cid)); }
    if (!s.exists()) return mostrarNuevos();
    const c = s.data();
    cliente = { id: cid, nombre: c.nombre, telefono: c.telefono, sellos: c.sellos || 0 };
    $("yaTengo").innerHTML =
      `<div>Agendas como <b>${escapar(c.nombre)}</b> · ${escapar(c.telefono)}<br>` +
      `<span class="muted">Tu tarjeta: ${cliente.sellos} de ${NEGOCIO.sellosPorTarjeta} sellos</span></div>` +
      `<button type="button" id="noSoyYo">No soy yo</button>`;
    $("yaTengo").classList.remove("hidden");
    $("datosNuevos").classList.add("hidden");
    $("noSoyYo").addEventListener("click", () => { cliente = null; otraPersona = true; mostrarNuevos(); $("nombre").focus(); });
  } catch (ex) { console.error(ex); mostrarNuevos(); }
}

// ---------- Promo que viene del link ----------
async function cargarPromo() {
  const t = params.get("promo");
  if (!t) return;
  let validas = NEGOCIO.promociones.map((p) => ({ ...p }));
  if (configurado) {
    try {
      const snap = await getDocs(collection(db, "promos"));
      if (!snap.empty) validas = snap.docs.map((d) => d.data()).filter((p) => p.activa !== false);
      const id = leerId();
      if (id) (await getDocs(collection(db, "clientes", id, "promos"))).forEach((d) => {
        if (d.data().activa !== false) validas.push(d.data());
      });
    } catch (ex) { console.error(ex); }
  }
  const encontrada = validas.find((p) => p.titulo === t);
  if (!encontrada) return;
  promo = t;
  promoInfo = encontrada;
  // Si la promo es de un servicio, dejarlo elegido
  if (encontrada.servicioId && !valor("servicio")) {
    const r = document.querySelector(`input[name="servicio"][value="${CSS.escape(encontrada.servicioId)}"]`);
    if (r) r.checked = true;
  }
  $("promoSel").innerHTML = `<span>Con la promo: <b>${escapar(t)}</b></span><button type="button" id="quitarPromo">Quitar</button>`;
  $("promoSel").classList.remove("hidden");
  $("quitarPromo").addEventListener("click", () => { promo = ""; $("promoSel").classList.add("hidden"); resumen(); });
  resumen();
}

// ---------- Resumen de abajo ----------
function resumen() {
  const s = NEGOCIO.servicios.find((x) => x.id === valor("servicio"));
  const fecha = valor("dia"), hora = valor("hora");
  $("resumen").innerHTML = `<b>${s ? escapar(s.nombre) : "Elige tu servicio"}${promo ? " · promo" : ""}</b>` +
    `<span>${fecha ? fechaLarga(fecha) : "Día"}${hora ? " · " + hora12(hora) : fecha ? " · hora" : " y hora"}</span>`;
  if (!s) { $("total").textContent = ""; $("promoNota").classList.add("hidden"); return; }
  const r = precioCon(s, fecha);
  $("total").innerHTML = r.aplica ? `<s>${pesos(r.normal)}</s> ${pesos(r.precio)}` : pesos(r.precio);
  const nota = $("promoNota");
  if (promo && (r.motivo || (!r.aplica && !(promoInfo && promoInfo.tipo)))) {
    nota.textContent = r.motivo || "El descuento de la promo se aplica en la barbería.";
    nota.classList.remove("hidden");
  } else if (r.aplica) {
    nota.textContent = `Con la promo pagas ${pesos(r.precio)} en lugar de ${pesos(r.normal)}.`;
    nota.classList.remove("hidden");
  } else nota.classList.add("hidden");
}

// ---------- Datos del cumpleaños ----------
function prepararCumple() {
  $("dia").innerHTML = '<option value="">Día</option>' + Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
  $("mes").innerHTML = '<option value="">Mes</option>' + MESES.map((m, i) => `<option value="${i + 1}">${m[0].toUpperCase() + m.slice(1)}</option>`).join("");
  $("telefono").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, "").slice(0, 11); });
}

// ---------- Apartar ----------
// Muestra el error dentro del paso que falta y brinca hasta ahí. `donde` = un elemento de ese paso.
function quitarFalta() {
  document.querySelectorAll(".paso.falta").forEach((p) => p.classList.remove("falta"));
  $("errorCita").classList.add("hidden");
}
function error(t, donde) {
  const caja = $("errorCita");
  quitarFalta();
  caja.textContent = t;
  caja.classList.remove("hidden");
  const paso = donde && donde.closest(".paso");
  if (!paso) { document.querySelector(".resumen-bar").before(caja); caja.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
  paso.querySelector(".paso-t").after(caja);
  paso.classList.add("falta");
  paso.scrollIntoView({ behavior: "smooth", block: "start" });
  if (donde.matches("input:not([type=checkbox]), select")) setTimeout(() => donde.focus({ preventScroll: true }), 450);
}
$("formCita").addEventListener("input", (e) => { if (e.target.closest(".paso.falta")) quitarFalta(); });

// Si algo falla al apartar, que no se pierda el cliente: botón para pedir la cita por WhatsApp
function errorConWhats(t, datos) {
  error(t);
  const s = datos.servicio, txt = [
    `Hola, quiero apartar una cita en ${NEGOCIO.nombre} 💈 (la página no me dejó)`,
    s ? `• Servicio: ${s.nombre}` : "", datos.fecha ? `• Día: ${fechaLarga(datos.fecha)}` : "",
    datos.hora ? `• Hora: ${horaCorta(datos.hora)}` : "", datos.nombre ? `• A nombre de: ${datos.nombre}` : ""
  ].filter(Boolean).join("\n");
  const a = document.createElement("a");
  a.className = "btn btn-primary"; a.style.cssText = "display:flex;margin-top:10px";
  a.href = `https://wa.me/${NEGOCIO.whatsapp}?text=${encodeURIComponent(txt)}`; a.target = "_blank"; a.rel = "noopener";
  a.textContent = "Apartar por WhatsApp";
  $("errorCita").appendChild(a);
}
// Firebase avisa con un código; solo "unavailable" significa de verdad que no hay internet
const sinInternet = (ex) => !navigator.onLine || (ex && ["unavailable", "deadline-exceeded"].includes(ex.code));

$("formCita").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("errorCita").classList.add("hidden");
  if (!configurado) return error("No se pudo conectar. Revisa tu internet y recarga la página.");
  const servicio = NEGOCIO.servicios.find((x) => x.id === valor("servicio"));
  const fecha = valor("dia"), hora = valor("hora"), barbero = valor("barbero");
  const comentario = $("comentario").value.trim().slice(0, 120);
  if (!servicio) return error("Te falta elegir qué te vamos a hacer.", $("opServicios"));
  if (!fecha) return error("Te falta elegir el día de tu cita.", $("opDias"));
  if (!hora) return error("Te falta elegir la hora de tu cita.", $("opHoras"));
  if (estaOcupada(fecha, hora)) return error("Esa hora ya está ocupada. Elige otra.", $("opHoras"));

  let nombre, telefono, cumple;
  const sinTarjeta = !cliente && soloNombre && modo === "nombre";   // solo el nombre: no se crea tarjeta
  if (cliente) { nombre = cliente.nombre; telefono = cliente.telefono; }
  else if (sinTarjeta) {
    nombre = $("nombre").value.trim();
    telefono = "";
    if (!nombre) return error("Te falta escribir tu nombre.", $("nombre"));
  }
  else {
    nombre = $("nombre").value.trim();
    telefono = $("telefono").value.trim();
    const d = Number($("dia").value), m = Number($("mes").value);
    if (!nombre) return error("Te falta escribir tu nombre.", $("nombre"));
    if (!/^([2-9]\d{9}|1\d{10})$/.test(telefono)) return error("Tu WhatsApp debe tener 10 dígitos (USA: 1 + 10 dígitos).", $("telefono"));
    if (!d || !m) return error("Te falta el día y mes de tu cumpleaños.", $(d ? "mes" : "dia"));
    if (!$("acepto").checked) return error("Te falta aceptar el aviso de privacidad.", $("acepto"));
    cumple = String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  const cobro = precioCon(servicio, fecha);
  const btn = $("btnApartar");
  btn.disabled = true; btn.textContent = "Apartando…";
  // Internet lento: no se cancela nada, solo se avisa y se da la opción de WhatsApp
  const lento = setTimeout(() => {
    btn.textContent = "Sigue apartando…";
    errorConWhats("Tu internet va lento. Espera unos segundos sin cerrar la página, o pide tu cita por WhatsApp.", { servicio, fecha, hora, nombre });
  }, 15000);
  let yaTenia = false;   // ese WhatsApp ya tiene tarjeta (con otro cumpleaños): no se crea otra
  try {
    let nuevaTarjeta = false;
    if (!cliente && !sinTarjeta) {
      // ¿Ya tiene tarjeta con ese WhatsApp? Así no se le crea otra
      let enc = await buscarTarjeta(telefono, cumple);
      if (!enc.cliente && !enc.yaTiene) {
        try {
          const id = await crearTarjeta({ nombre, telefono, cumple, sellos: 0, facialCanjeado: false, tarjetas: 0, creado: serverTimestamp() });
          enc = { cliente: { id, nombre, telefono, sellos: 0 } };
          nuevaTarjeta = true;
        } catch (ex) {
          if (sinInternet(ex)) throw ex;
          enc = await buscarTarjeta(telefono, cumple);   // alguien lo registró justo antes
        }
      }
      if (enc.cliente) {
        cliente = { id: enc.cliente.id, nombre: enc.cliente.nombre || nombre, telefono, sellos: enc.cliente.sellos || 0 };   // si la cita falla, no se crea otra tarjeta
        if (!otraPersona) guardarId(cliente.id);
      } else yaTenia = true;
    }
    // Se aparta la hora y se guarda la cita juntas: si alguien ya la ganó, no se guarda nada.
    // Si justo le ganaron ese lugar, se intenta en el otro lugar libre de la misma hora (cuando hay 2 sillas).
    const ref = doc(collection(db, "citas"));
    const min = servicio.min || 60;
    for (;;) {
      const silla = sillaLibre(hora, tomadasDe(fecha), min, sillas);
      if (!silla) {
        pintarDias(); pintarHoras(); resumen();
        error(`Las ${horaCorta(hora)} se acaban de ocupar. Elige otra hora.`, $("opHoras"));
        btn.disabled = false; btn.textContent = "Apartar cita";
        return;
      }
      const id = slotId(fecha, hora, silla);
      const lote = writeBatch(db);
      lote.set(doc(db, "ocupados", id), { fecha, hora, min, creado: serverTimestamp(), ...(silla > 1 ? { silla } : {}) });
      lote.set(ref, {
        nombre, telefono,
        servicioId: servicio.id, servicio: servicio.nombre, precio: cobro.precio, precioNormal: cobro.normal,
        fecha, hora, min, promo, barbero, comentario,
        clienteId: cliente ? cliente.id : "", nuevaTarjeta,
        estado: "pendiente", creado: serverTimestamp(), ...(silla > 1 ? { silla } : {})
      });
      try { await lote.commit(); break; }
      catch (ex) {
        const tomada = await getDoc(doc(db, "ocupados", id)).then((d) => d.exists()).catch(() => false);
        if (!tomada) throw ex;
        ocupados.set(id, { fecha, hora, min: 60, silla, todas: false });   // ese lugar ya lo ganaron: se prueba el siguiente
      }
    }
    clearTimeout(lento);
    mostrarListo({ folio: "TB-" + ref.id.slice(0, 5).toUpperCase(), servicio, fecha, hora, barbero, comentario, nombre, nuevaTarjeta, cobro, yaTenia });
  } catch (ex) {
    clearTimeout(lento);
    console.error(ex);
    errorConWhats(sinInternet(ex)
      ? "No hay conexión a internet. Revisa tu señal e intenta de nuevo, o pide tu cita por WhatsApp."
      : "No se pudo apartar esa hora. Intenta con otra hora, o pide tu cita por WhatsApp.", { servicio, fecha, hora, nombre });
    btn.disabled = false; btn.textContent = "Apartar cita";
  }
});

function mostrarListo({ folio, servicio, fecha, hora, barbero, comentario, nombre, nuevaTarjeta, cobro, yaTenia }) {
  const lineas = [
    `Hola, acabo de apartar mi cita en ${NEGOCIO.nombre} 💈`,
    "",
    cobro.aplica
      ? `• Servicio: ${servicio.nombre} (con cita) – ${pesos(cobro.precio)} con promo (normal ${pesos(cobro.normal)})`
      : `• Servicio: ${servicio.nombre} (con cita) – ${pesos(cobro.precio)}`,
    `• Día: ${fechaLarga(fecha)}`,
    `• Hora: ${hora12(hora)}`,
    barbero ? `• Con: ${barbero}` : null,
    promo ? `• Promo: ${promo}` : null,
    `• A nombre de: ${nombre}`,
    comentario ? `• Nota: ${comentario}` : null,
    "",
    `Folio: ${folio}`
  ].filter((l) => l !== null);
  $("btnWhats").href = `https://wa.me/${NEGOCIO.whatsapp}?text=${encodeURIComponent(lineas.join("\n"))}`;

  const filas = [
    ["Folio", `<b class="folio">${folio}</b>`],
    ["Servicio", `<b>${escapar(servicio.nombre)}</b>`],
    ["Día", `<b>${fechaLarga(fecha)}</b>`],
    ["Hora", `<b>${hora12(hora)}</b>`],
    barbero ? ["Con", `<b>${escapar(barbero)}</b>`] : null,
    promo ? ["Promo", `<b>${escapar(promo)}</b>`] : null,
    ["Total", cobro.aplica ? `<b><s class="tachado">${pesos(cobro.normal)}</s> ${pesos(cobro.precio)}</b>` : `<b>${pesos(cobro.precio)}</b>`],
    ["Incluye", `<b>${escapar(NEGOCIO.beneficios.conCita.join(", "))}</b>`]
  ].filter(Boolean);
  $("ticket").innerHTML = filas.map(([a, b]) => `<div><span>${a}</span>${b}</div>`).join("");
  $("btnTarjeta").classList.toggle("hidden", !cliente);
  if (cliente) $("btnTarjeta").href = "tarjeta.html?id=" + encodeURIComponent(cliente.id);
  $("notaTarjeta").textContent = yaTenia
    ? "Ese WhatsApp ya tiene tarjeta de sellos. Al llegar a tu cita te ponemos tu sello en ella."
    : !cliente
    ? "Apartaste solo con tu nombre, así que esta cita no junta sellos. Cuando quieras tu tarjeta, pídela en la barbería."
    : nuevaTarjeta
    ? "Te creamos tu tarjeta de sellos. Al llegar a tu cita te ponemos tu sello."
    : "Al llegar a tu cita te ponemos tu sello en tu tarjeta.";
  if (!cliente && !yaTenia) $("leadListo").textContent = "Tu hora ya quedó apartada a tu nombre. Como no dejaste WhatsApp, avísanos tú con el botón de abajo para confirmarte.";

  $("formCita").classList.add("hidden");
  document.querySelector(".page-head").classList.add("hidden");
  $("vistaListo").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
  $("vistaListo").focus({ preventScroll: true });
}

// ---------- Inicio ----------
pintarServicios();
pintarBarberos();
pintarDias();
prepararCumple();
document.addEventListener("change", (e) => {
  if (e.target.name === "servicio") { pintarDias(); pintarHoras(); }   // otra duración → otras horas libres
  if (e.target.name === "dia") { pintarServicios(); pintarHoras(); setTimeout(() => $("opHoras").scrollIntoView({ behavior: "smooth", block: "nearest" }), 60); }
  if (["servicio", "dia", "hora"].includes(e.target.name)) resumen();
  if (e.target.closest(".paso.falta")) quitarFalta();
});
pintarModo();
resumen();
if (!configurado) { $("sinConfig").classList.remove("hidden"); mostrarNuevos(); }
else { cargarCliente(); cargarPromo(); escucharOcupados(); }
