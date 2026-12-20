// Conexión a Firebase (no necesitas editar este archivo)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, writeBatch, collection } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

export const configurado = !String(firebaseConfig.apiKey).includes("PEGA_AQUI");
export const app = configurado ? initializeApp(firebaseConfig) : null;
export const db = configurado ? getFirestore(app) : null;
export const auth = configurado ? getAuth(app) : null;

// Utilidades compartidas
export const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];

export function esMesDeCumple(cumple) {
  if (!cumple) return false;
  const mes = Number(cumple.split("-")[0]);
  return mes === new Date().getMonth() + 1;
}

export function cumpleBonito(cumple) {
  if (!cumple) return "";
  const [m, d] = cumple.split("-").map(Number);
  return `${d} de ${MESES[m - 1]}`;
}

export function escapar(texto) {
  return String(texto ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

// Versión corta del premio para que quepa dentro del círculo: "Facial gratis" → "FACIAL\nGRATIS", "50% de descuento…" → "50%\nDESC."
export function premioCorto(texto) {
  const t = String(texto || "").trim();
  const pct = t.match(/(\d+)\s*%/);
  if (pct) return `${pct[1]}%\nDESC.`;
  const palabras = t.split(/\s+/).filter((w) => !/^(de|en|el|la|los|las|tu|tus|un|una|y|con|al|del|para)$/i.test(w));
  return palabras.slice(0, 2).join("\n").toUpperCase();
}

// Nivel PRO: ya llenó al menos una tarjeta
export const esPro = (c) => (c?.tarjetas || 0) >= 1;
export function premiosDe(c, NEGOCIO) {
  const pro = esPro(c) && NEGOCIO.pro;
  return {
    pro: !!pro,
    mitad: { en: NEGOCIO.premioMitad.en, texto: pro ? NEGOCIO.pro.premioMitad : NEGOCIO.premioMitad.texto },
    fin: { en: NEGOCIO.premioFinal.en, texto: pro ? NEGOCIO.pro.premioFinal : NEGOCIO.premioFinal.texto }
  };
}

// Dibuja la cuadrícula de sellos dentro de `el` (c = el cliente, para saber si es PRO)
export function pintarSellos(el, sellos, NEGOCIO, c) {
  el.innerHTML = "";
  const { mitad, fin } = premiosDe(c, NEGOCIO);
  for (let i = 1; i <= NEGOCIO.sellosPorTarjeta; i++) {
    const s = document.createElement("div");
    const premio = i === mitad.en ? mitad.texto : i === fin.en ? fin.texto : "";
    s.className = "sello" + (i <= sellos ? " lleno" : "") + (premio ? " premio" : "") + (premio && i > sellos ? " con-texto" : "");
    s.textContent = i <= sellos ? "✓" : (premio ? premioCorto(premio) : i);
    if (premio) s.title = premio;
    s.setAttribute("aria-label", `Sello ${i}${i <= sellos ? ", obtenido" : ""}${premio ? ", premio: " + premio : ""}`);
    el.appendChild(s);
  }
}

// ---------- Horario y días abiertos ----------
// Se guarda en config/agenda desde el panel:
//   semana: [ {abierto, abre, cierra} ×7 ]   (0 = domingo … 6 = sábado)
//   dias:   { "2026-10-18": {cerrado:true} | {abre, cierra} }   (días especiales)
// Si todavía no existe, se usa el horario de firebase-config.js.
const aMinH = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + (m || 0); };
const aHH = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export function semanaBase(NEGOCIO) {
  const h = NEGOCIO.horario;
  return [0, 1, 2, 3, 4, 5, 6].map((d) => ({ abierto: h.dias.includes(d), abre: h.abre, cierra: h.cierra }));
}

export function agendaLimpia(agenda, NEGOCIO) {
  const base = semanaBase(NEGOCIO);
  const semana = Array.isArray(agenda?.semana) && agenda.semana.length === 7
    ? agenda.semana.map((s, i) => ({ abierto: !!s?.abierto, abre: s?.abre || base[i].abre, cierra: s?.cierra || base[i].cierra }))
    : base;
  return { semana, dias: (agenda && typeof agenda.dias === "object" && agenda.dias) || {} };
}

// Cómo queda un día: { abierto, abre, cierra, especial }
export function diaDe(agenda, NEGOCIO, fecha) {
  const a = agendaLimpia(agenda, NEGOCIO);
  const [y, m, d] = fecha.split("-").map(Number);
  const normal = a.semana[new Date(y, m - 1, d).getDay()];
  const esp = a.dias[fecha];
  if (esp) {
    if (esp.cerrado) return { abierto: false, abre: normal.abre, cierra: normal.cierra, especial: true };
    return { abierto: true, abre: esp.abre || normal.abre, cierra: esp.cierra || normal.cierra, especial: true };
  }
  return { ...normal, especial: false };
}

// Horas para citas: cada `paso` min desde que abre; la última cita empieza a la hora de cierre.
export function horasCitaDe(info, paso = 30, dur = paso) {   // dur ya no limita el final (se queda por compatibilidad)
  if (!info || !info.abierto) return [];
  const out = [];
  for (let m = aMinH(info.abre); m <= aMinH(info.cierra); m += paso) out.push(aHH(m));
  return out;
}

// ¿Una cita de `dur` min a esa hora se encima con otra? ocupadas: [{hora, min}] (sin min = 60, citas viejas)
export function chocaHora(hora, ocupadas, dur = 60) {
  const a = aMinH(hora);
  return ocupadas.some((o) => { const b = aMinH(o.hora), d = Number(o.min) || 60; return a < b + d && b < a + dur; });
}
export const durDe = (NEGOCIO, servicioId) => (NEGOCIO.servicios.find((s) => s.id === servicioId) || {}).min || 60;

// "11:30" → "11:30 am", "13:00" → "1 pm"
export function horaBonita(hhmm) {
  const m = aMinH(hhmm), h = Math.floor(m / 60), mm = m % 60;
  return `${((h + 11) % 12) + 1}${mm ? ":" + String(mm).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`;
}

// ---------- Servicios y precios que el barbero cambia desde el panel ----------
// Se guardan en config/servicios: { lista: [{ id, nombre, precio, min, desde, agenda }], soloNombre }
//   agenda: false = no se puede agendar en la página (solo sale en la caja del panel)
// Si todavía no existe, se usan los de firebase-config.js.
export function serviciosDe(data) {
  if (!data || !Array.isArray(data.lista)) return null;
  const lista = data.lista
    .filter((s) => s && s.id && String(s.nombre || "").trim() && Number(s.precio) >= 0)
    .map((s) => ({
      id: String(s.id), nombre: String(s.nombre).trim(),
      sinCita: Number(s.precio), conCita: Number(s.precio),
      min: Number(s.min) || 40, desde: !!s.desde, soloCaja: s.agenda === false
    }));
  return lista.length ? lista : null;
}
// Cambia NEGOCIO.servicios en su lugar (todas las páginas leen de ahí). Devuelve true si cambió algo.
export function aplicarServicios(NEGOCIO, data) {
  const lista = serviciosDe(data);
  if (!lista) return false;
  NEGOCIO.servicios.splice(0, NEGOCIO.servicios.length, ...lista);
  return true;
}

// ---------- Dos (o más) citas a la misma hora ----------
// Cada cita ocupa una "silla". Con 2 sillas caben 2 citas al mismo tiempo (uno para cada barbero).
// ocupadas: [{ hora, min, silla, todas }] — `todas` = hora bloqueada desde el panel (apaga todas las sillas).
// Devuelve la primera silla libre (1..sillas) o 0 si ya no cabe nadie.
export function sillaLibre(hora, ocupadas, dur = 60, sillas = 1) {
  if (chocaHora(hora, ocupadas.filter((o) => o.todas), dur)) return 0;
  for (let k = 1; k <= sillas; k++) {
    if (!chocaHora(hora, ocupadas.filter((o) => !o.todas && (Number(o.silla) || 1) === k), dur)) return k;
  }
  return 0;
}
// Id del documento en "ocupados": la silla 1 queda igual que siempre; las demás llevan _2, _3…
export const slotId = (fecha, hora, silla = 1) => `${fecha}_${hora}` + (silla > 1 ? `_${silla}` : "");
// Cuántas sillas hay: lo que el barbero puso en el panel (config/servicios.sillas) o lo de firebase-config.js
export const sillasDe = (NEGOCIO, data) => Math.max(1, Math.min(4, Number(data && data.sillas) || Number(NEGOCIO.citas.sillas) || 1));


// ---------- Índice WhatsApp → tarjeta (para no crear tarjetas repetidas) ----------
// La página no puede buscar clientes por número (privacidad), así que se guarda un índice:
//   tels/{numero}          = {}      → "este WhatsApp ya tiene tarjeta"
//   tels/{numero}_{MM-DD}  = { id }  → la tarjeta de ese WhatsApp con ese cumpleaños
const llaveTel = (tel, cumple) => (cumple ? `${tel}_${cumple}` : tel);
const telValido = (t) => /^([2-9]\d{9}|1\d{10})$/.test(String(t || ""));
const cumpleValido = (c) => /^[0-1]\d-[0-3]\d$/.test(String(c || ""));

// Busca la tarjeta de un WhatsApp + cumpleaños. Devuelve { cliente } si es suya,
// { yaTiene: true } si ese número ya tiene tarjeta (con otro cumpleaños o sin él), o {} si no tiene.
export async function buscarTarjeta(tel, cumple) {
  try { return await buscarTarjeta_(tel, cumple); }
  catch (ex) { if (ex.code === "permission-denied") return {}; throw ex; }   // reglas viejas: se sigue como antes
}
async function buscarTarjeta_(tel, cumple) {
  if (cumple) {
    const k = await getDoc(doc(db, "tels", llaveTel(tel, cumple)));
    if (k.exists() && k.data().id) {
      let s = await getDoc(doc(db, "clientes", k.data().id));
      if (s.exists() && s.data().unidoA) s = await getDoc(doc(db, "clientes", s.data().unidoA));
      if (s.exists() && s.data().telefono === tel) return { cliente: { id: s.id, ...s.data() } };
    }
  }
  const m = await getDoc(doc(db, "tels", tel));
  return m.exists() ? { yaTiene: true } : {};
}

// Crea la tarjeta y su índice al mismo tiempo. Si alguien registró ese WhatsApp un segundo antes, falla y no crea nada.
export async function crearTarjeta(datos) {
  const ref = doc(collection(db, "clientes"));
  const lote = writeBatch(db);
  lote.set(ref, datos);
  lote.set(doc(db, "tels", datos.telefono), {});
  if (cumpleValido(datos.cumple)) lote.set(doc(db, "tels", llaveTel(datos.telefono, datos.cumple)), { id: ref.id });
  try { await lote.commit(); }
  catch (ex) {
    if (ex.code !== "permission-denied") throw ex;
    // Si ni siquiera se puede leer el índice, las reglas nuevas no están publicadas: se crea la tarjeta sola, como antes
    const hayReglas = await getDoc(doc(db, "tels", datos.telefono)).then(() => true, () => false);
    if (hayReglas) throw ex;
    await setDoc(ref, datos);
  }
  return ref.id;
}

// Panel: agrega al índice una tarjeta creada ahí (no rompe nada si falla)
export async function indexarTarjeta(id, tel, cumple) {
  if (!telValido(tel)) return;
  try {
    await setDoc(doc(db, "tels", tel), {});
    if (cumpleValido(cumple)) await setDoc(doc(db, "tels", llaveTel(tel, cumple)), { id });
  } catch (ex) { console.error(ex); }
}

// Panel: revisa todas las tarjetas y llena el índice que falte (la más antigua de cada número gana)
export async function indexarTodas(clientes) {
  const hay = new Map((await getDocs(collection(db, "tels"))).docs.map((d) => [d.id, d.data().id || ""]));
  const quiere = new Map();
  [...clientes].filter((c) => !c.unidoA && telValido(c.telefono))
    .sort((a, b) => ((a.creado && a.creado.seconds) || 0) - ((b.creado && b.creado.seconds) || 0))
    .forEach((c) => {
      if (!quiere.has(c.telefono)) quiere.set(c.telefono, "");
      const k = llaveTel(c.telefono, c.cumple);
      if (cumpleValido(c.cumple) && !quiere.has(k)) quiere.set(k, c.id);
    });
  const ids = new Set(clientes.filter((c) => !c.unidoA).map((c) => c.id));
  const falta = [...quiere].filter(([k, id]) => !hay.has(k) || (id && hay.get(k) !== id && !ids.has(hay.get(k))));
  for (let i = 0; i < falta.length; i += 400) {
    const lote = writeBatch(db);
    falta.slice(i, i + 400).forEach(([k, id]) => lote.set(doc(db, "tels", k), id ? { id } : {}));
    await lote.commit();
  }
  return falta.length;
}



// Precios por día (ej. 24 y 31 de diciembre): viven en precios.js para que la página los use sin Firebase
export { aplicarEspecial, precioEspecial, precioDia, textoEspecial } from "./precios.js";
