// Precios por día (no depende de Firebase)
const MESES_P = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
// ---------- Precios por día (ej. 24 y 31 de diciembre) ----------
// NEGOCIO.especial = { dias: ["2026-12-24", …], precios: { servicioId: precio } }
export function aplicarEspecial(NEGOCIO, data) {
  if (data && data.especial && Array.isArray(data.especial.dias)) NEGOCIO.especial = data.especial;
}
// Precio especial de ese servicio ese día, o 0 si ese día no es especial
export function precioEspecial(NEGOCIO, s, fecha) {
  const e = NEGOCIO.especial;
  if (!s || !fecha || !e || !(e.dias || []).includes(fecha)) return 0;
  return Number((e.precios || {})[s.id]) > 0 ? Number(e.precios[s.id]) : 0;
}
// Precio de un servicio en una fecha (si no hay especial, el de siempre)
export const precioDia = (NEGOCIO, s, fecha, conCita = true) => precioEspecial(NEGOCIO, s, fecha) || (conCita ? s.conCita : s.sinCita);
// "23, 24, 30 y 31 de diciembre: Corte $200 · Corte y barba $300" (solo días que no han pasado), o ""
export function textoEspecial(NEGOCIO, hoy) {
  const e = NEGOCIO.especial;
  if (!e) return "";
  const dias = (e.dias || []).filter((f) => f >= hoy).sort();
  const precios = Object.entries(e.precios || {}).map(([id, p]) => [NEGOCIO.servicios.find((s) => s.id === id), Number(p)]).filter(([s, p]) => s && p > 0);
  if (!dias.length || !precios.length) return "";
  const grupos = [];
  dias.forEach((f) => {
    const [, m, d] = f.split("-").map(Number), g = grupos[grupos.length - 1];
    if (g && g.m === m) g.d.push(d); else grupos.push({ m, d: [d] });
  });
  const y = (arr) => arr.length > 1 ? arr.slice(0, -1).join(", ") + " y " + arr[arr.length - 1] : String(arr[0]);
  const fechas = y(grupos.map((g) => `${y(g.d)} de ${MESES_P[g.m - 1]}`));
  return `${fechas}: ` + precios.map(([s, p]) => `${s.nombre} $${p}`).join(" · ");
}
