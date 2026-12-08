/* PANEL DE ADMINISTRACIÓN: login, lista de productos, formulario, fotos. Habla con Supabase por HTTP. */
const $ = s => document.querySelector(s);
const U = SUPABASE.url.replace(/\/$/, ""), K = SUPABASE.key;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cop = n => "$" + Number(n || 0).toLocaleString("es-CO");
let ses = null, prods = [], f = null; // f = estado del formulario abierto
try { ses = JSON.parse(localStorage.getItem("adm_ses")); } catch (e) {}

// ---------- utilidades ----------
function toast(t, mal) { const e = $("#toast"); e.textContent = t; e.className = "toast" + (mal ? " mal" : ""); e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 3200); }
const guardarSes = d => { ses = { access_token: d.access_token, refresh_token: d.refresh_token, exp: Math.floor(Date.now() / 1000) + (d.expires_in || 3600) }; localStorage.setItem("adm_ses", JSON.stringify(ses)); };
function salir() { ses = null; localStorage.removeItem("adm_ses"); $("#app").hidden = true; $("#modal").hidden = true; $("#login").hidden = false; }
async function auth(tipo, cuerpo) {
  const r = await fetch(`${U}/auth/v1/token?grant_type=${tipo}`, { method: "POST", headers: { apikey: K, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error_description || d.msg || "Error de acceso"); guardarSes(d);
}
async function token() {
  if (!ses) throw new Error("sin sesión");
  if (ses.exp - Date.now() / 1000 < 60) { try { await auth("refresh_token", { refresh_token: ses.refresh_token }); } catch (e) { salir(); throw e; } }
  return ses.access_token;
}
async function api(ruta, op = {}) {
  const t = await token();
  const r = await fetch(U + ruta, { ...op, headers: { apikey: K, Authorization: "Bearer " + t, ...(op.json ? { "Content-Type": "application/json" } : {}), ...(op.headers || {}) }, body: op.json ? JSON.stringify(op.json) : op.body });
  if (r.status === 401) { salir(); throw new Error("Tu sesión venció, entra de nuevo."); }
  if (!r.ok) { let m = r.status; try { const d = await r.json(); m = d.message || d.error || m; } catch (e) {} throw new Error(m); }
  return r.status === 204 ? null : r.json().catch(() => null);
}
// Encuadre de las fotos de productos: la posición se guarda al final del enlace, como "…foto.webp#p=50,20" (x,y en %).
// Sin "#p=" la foto se centra. fotoSrc() devuelve el enlace limpio y fotoPos() la posición lista para CSS.
const fotoSrc = s => String(s || "").split("#p=")[0];
const fotoPos = s => { const m = String(s || "").match(/#p=(\d{1,3}),(\d{1,3})/); return m ? `${Math.min(100, +m[1])}% ${Math.min(100, +m[2])}%` : "center"; };
const rutaFoto = url => (url.split("/object/public/fotos/")[1] || "").split("#")[0];
// Las fotos nuevas viven en Cloudflare R2 (función fotos); las viejas siguen en Supabase hasta que se pasen con "Pasar fotos a R2".
async function fotosApi(cuerpo) {
  const r = await fetch("/.netlify/functions/fotos", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await token() }, body: JSON.stringify(cuerpo) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Error " + r.status);
  return d;
}
const aBase64 = b => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.onerror = no; fr.readAsDataURL(b); });
async function subirFotoR2(b, nombre) { return (await fotosApi({ accion: "subir", nombre, tipo: b.type, datos: await aBase64(b) })).url; }
const borrarFotos = urls => {
  const viejas = urls.map(rutaFoto).filter(Boolean), nuevas = urls.filter(u => u && !u.includes("/object/public/fotos/") && !u.startsWith("blob:"));
  return Promise.all([
    viejas.length ? api("/storage/v1/object/fotos", { method: "DELETE", json: { prefixes: viejas } }).catch(() => {}) : null,
    nuevas.length ? fotosApi({ accion: "borrar", urls: nuevas }).catch(() => {}) : null
  ]);
};

// ---------- arranque / login ----------
$("#tNombre").textContent = TIENDA.nombre;
async function iniciar() {
  if (!U || !K) { $("#login").hidden = false; $("#fLogin").innerHTML = "<h1>Falta configurar</h1><p>Abre <b>js/datos/config.js</b> y pega la URL y la clave de Supabase. Los pasos están en GUIA-ADMIN.md.</p>"; return; }
  if (!ses) { $("#login").hidden = false; return; }
  try { await cargar(); $("#login").hidden = true; $("#app").hidden = false; } catch (e) { if (!ses) $("#login").hidden = false; else { $("#login").hidden = true; $("#app").hidden = false; toast(e.message, true); } }
}
$("#fLogin").onsubmit = async e => {
  e.preventDefault(); $("#lErr").textContent = "";
  try { await auth("password", { email: $("#lMail").value.trim(), password: $("#lPass").value }); $("#lPass").value = ""; await cargar(); $("#login").hidden = true; $("#app").hidden = false; }
  catch (x) { $("#lErr").textContent = /invalid/i.test(x.message) ? "Correo o contraseña incorrectos." : x.message; }
};
$("#bSalir").onclick = salir;

// ---------- lista ----------
async function cargar() { prods = await api("/rest/v1/productos?select=*&order=orden.asc,id.desc"); pintar(); if (typeof contarNuevos === "function") contarNuevos(); }
function pintar() {
  const q = $("#fBus").value.trim().toLowerCase(), g = $("#fGrupo").value;
  const l = prods.filter(p => (!g || p.grupo === g) && (!q || `${p.nombre} ${p.marca} ${p.cat}`.toLowerCase().includes(q)));
  $("#cuenta").textContent = `${l.length} producto${l.length === 1 ? "" : "s"}`;
  $("#lista").innerHTML = l.length ? l.map(p => `<div class="it ${p.activo ? "" : "off"}" data-id="${p.id}">
    ${p.imgs[0] ? `<img src="${esc(fotoSrc(p.imgs[0]))}" style="object-position:${fotoPos(p.imgs[0])}" alt="">` : `<div class="ph0"></div>`}
    <div><h3>${esc(p.nombre)}</h3><div class="m">${esc(p.grupo)} · ${esc(canonCat(p.grupo, p.cat))}${p.marca ? " · " + esc(p.marca) : ""}${p.activo ? "" : " · <b>OCULTO</b>"}</div>
    <div class="pr">${Number(p.precio_antes) > p.precio ? `<s class="mut">${cop(p.precio_antes)}</s> ` : ""}${cop(p.precio)}${Number(p.precio_antes) > p.precio ? ` <span class="dsc">−${Math.round((1 - p.precio / p.precio_antes) * 100)}%</span>` : ""}</div><div>${p.tallas.map(t => `<span class="tg ${p.agotadas.includes(t) ? "ag" : ""}">${esc(t)}${p.stock && p.stock[t] != null ? " · " + p.stock[t] : ""}</span>`).join("")}</div></div>
    <div class="acc"><button class="b" data-a="ed">Editar</button><button class="b" data-a="dup">Duplicar</button><button class="b del" data-a="del">Eliminar</button></div></div>`).join("")
    : `<p class="mut">${prods.length ? "No hay resultados." : "Aún no tienes productos. Toca “+ Nuevo producto”."}</p>`;
}
$("#fBus").oninput = pintar; $("#fGrupo").onchange = pintar;
$("#lista").onclick = async e => {
  const a = e.target.dataset.a, id = e.target.closest(".it")?.dataset.id; if (!a) return;
  const p = prods.find(x => x.id == id);
  if (a === "ed") { try { const r = await api(`/rest/v1/productos?id=eq.${p.id}&select=*`); abrir(r && r[0] ? r[0] : p); } catch (x) { abrir(p); } }
  if (a === "dup") abrir({ ...p, id: null, nombre: p.nombre + " (copia)", imgs: [] });
  if (a === "del" && confirm(`¿Eliminar “${p.nombre}”? No se puede deshacer.`)) {
    try { await api(`/rest/v1/productos?id=eq.${p.id}`, { method: "DELETE" }); await borrarFotos(p.imgs); prods = prods.filter(x => x.id !== p.id); pintar(); toast("Producto eliminado"); } catch (x) { toast(x.message, true); }
  }
};

// ---------- formulario ----------
// Unidades por talla: usa el stock guardado; si el producto es antiguo (sin stock), 1 unidad por talla disponible y 0 por agotada
const stockInicial = p => { const st = p?.stock || {}, o = {}; (p?.tallas || []).forEach(t => { const n = Math.floor(+st[t]); o[t] = st[t] !== undefined && n >= 0 ? n : ((p.agotadas || []).includes(t) ? 0 : 1); }); return o; };
function abrir(p) {
  f = { id: p?.id || null, tallas: [...(p?.tallas || [])], agotadas: [...(p?.agotadas || [])], stock: stockInicial(p), imgs: [...(p?.imgs || [])], originales: p?.id ? [...p.imgs] : [], nuevas: [], subiendo: 0, enc: null };
  $("#enc").hidden = true;
  $("#mTit").textContent = p?.id ? "Editar producto" : "Nuevo producto";
  $("#pGrupo").value = p?.grupo || "hombre"; $("#pCat").value = p ? canonCat(p.grupo, p.cat) : ""; $("#pNombre").value = p?.nombre || ""; $("#pMarca").value = p?.marca || "";
  const antes = Number(p?.precio_antes) || 0, conDesc = antes > (p?.precio || 0);
  f.colDesc = !!p && "precio_antes" in p;       // la columna existe en la base (se ejecutó sql/descuentos.sql)
  $("#pPrecio").value = p ? (conDesc ? antes : p.precio) : ""; $("#pDesc").value = conDesc ? Math.round((1 - p.precio / antes) * 100) : ""; $("#pActivo").checked = p?.activo ?? true; $("#pErr").textContent = ""; $("#mGuardar").disabled = false;
  $("#pTipoT").value = tipoTallaDeCat(p?.cat);
  catList(); precioF(); pintarTallas(); pintarFotos(); $("#modal").hidden = false; $("#pNombre").focus();
}
function catList() {
  const g = $("#pGrupo").value, c = new Set([...(SECCIONES[g]?.cats || []), ...prods.filter(p => p.grupo === g).map(p => canonCat(g, p.cat))]);
  $("#dCat").innerHTML = [...c].map(x => `<option value="${esc(x)}">`).join("");
}
$("#pGrupo").onchange = catList;
$("#pCat").oninput = () => { const t = tipoTallaDeCat($("#pCat").value); if (t !== $("#pTipoT").value) { $("#pTipoT").value = t; pintarTallas(); } };   // Gorras -> tallas de gorra, Calzado/Tenis -> tallas europeas
$("#pTipoT").onchange = pintarTallas;
// Descuento: se escribe el precio normal y el %; se guarda "precio" (lo que se cobra) y "precio_antes" (el normal, tachado en la tienda)
function calcPrecio() {
  const normal = Math.max(0, Math.round(+$("#pPrecio").value || 0)), pct = Math.min(90, Math.max(0, Math.round(+$("#pDesc").value || 0)));
  const final = pct ? Math.max(100, Math.round(normal * (100 - pct) / 100 / 100) * 100) : normal;
  return final < normal ? { normal, pct, final } : { normal, pct: 0, final: normal };
}
const precioF = () => {
  $("#pPrecioF").textContent = $("#pPrecio").value ? cop($("#pPrecio").value) + " COP" : "";
  const c = calcPrecio(); $("#pFinal").innerHTML = !c.normal ? "—" : c.pct ? `<b>${cop(c.final)}</b> <s class="mut">${cop(c.normal)}</s> <span class="mut">(−${c.pct}%)</span>` : `<b>${cop(c.final)}</b> <span class="mut">sin descuento</span>`;
};
$("#pPrecio").oninput = precioF; $("#pDesc").oninput = precioF;
function pintarTallas() {
  const tipo = TIPOS_TALLA[$("#pTipoT").value] || TIPOS_TALLA.ropa;
  $("#tAyuda").textContent = tipo.ayuda; $("#pTallaX").placeholder = "Otra talla" + (tipo.ejemplo ? ` (ej: ${tipo.ejemplo})` : " (ej: Única)");
  $("#pTallaX").parentElement.hidden = !!tipo.sinOtra;   // calzado: solo las tallas de la lista, sin "Otra talla"
  $("#presets").innerHTML = tipo.grupos.map(g => `${g.t ? `<span class="gt">${esc(g.t)}</span>` : ""}<div class="chips">${g.l.map(t => `<button type="button" data-t="${esc(t)}" class="${f.tallas.includes(t) ? "on" : ""}"${g.cm && g.cm[t] ? ` title="${g.cm[t]} cm"` : ""}>${esc(t)}</button>`).join("")}</div>`).join("");
  f.tallas.sort(ordenTalla);
  $("#selT").innerHTML = f.tallas.length ? f.tallas.map(t => `<span class="${f.stock[t] === 0 ? "ag" : ""}"><b>${esc(t)}</b><input type="number" min="0" step="1" inputmode="numeric" value="${f.stock[t] ?? 0}" data-s="${esc(t)}" aria-label="Unidades talla ${esc(t)}"><i data-q="${esc(t)}" title="Quitar">×</i></span>`).join("") : '<small class="mut">Aún no has elegido tallas.</small>';
}
function quitarT(t) { f.tallas = f.tallas.filter(x => x !== t); f.agotadas = f.agotadas.filter(x => x !== t); delete f.stock[t]; }
$("#presets").onclick = e => { const t = e.target.dataset.t; if (!t) return; f.tallas.includes(t) ? quitarT(t) : (f.tallas.push(t), f.stock[t] = 1); pintarTallas(); };
$("#selT").onclick = e => {
  if (e.target.dataset.q) { quitarT(e.target.dataset.q); return pintarTallas(); }
};
$("#selT").oninput = e => {                       // al cambiar el número: 0 = agotada (se tacha al instante)
  const t = e.target.dataset.s; if (t == null) return;
  f.stock[t] = Math.max(0, Math.floor(+e.target.value || 0)); e.target.closest("span").classList.toggle("ag", f.stock[t] === 0);
};
const addT = () => { const t = $("#pTallaX").value.trim(); if (t && !f.tallas.includes(t)) { f.tallas.push(t); f.stock[t] = 1; } $("#pTallaX").value = ""; pintarTallas(); };
$("#bTalla").onclick = addT; $("#pTallaX").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); addT(); } };

// ---------- fotos (se reducen en el navegador y se suben a Supabase Storage) ----------
async function reducir(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  let b = await new Promise(r => c.toBlob(r, "image/webp", .82)), ext = "webp";
  if (!b || b.type !== "image/webp") { b = await new Promise(r => c.toBlob(r, "image/jpeg", .85)); ext = "jpg"; }
  return { b, ext };
}
async function subir(files) {
  for (const file of [...files]) {
    if (!file.type.startsWith("image/")) { toast(`“${file.name}” no es una imagen`, true); continue; }
    const marca = { url: URL.createObjectURL(file), sub: true }; f.imgs.push(marca.url); f.subiendo++; pintarFotos(f.imgs.length - 1);
    try {
      const { b, ext } = await reducir(file), path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const url = await subirFotoR2(b, path), i = f.imgs.indexOf(marca.url);
      if (i >= 0) { f.imgs[i] = url; f.nuevas.push(url); } else await borrarFotos([url]);
    } catch (x) { f.imgs = f.imgs.filter(u => u !== marca.url); toast("No se pudo subir la foto: " + x.message, true); }
    f.subiendo--; pintarFotos();
  }
}
function pintarFotos() {
  $("#fotos").innerHTML = f.imgs.map((u, i) => `<div class="f ${u.startsWith("blob:") ? "sub" : ""}${f.enc === i ? " enc" : ""}"><img src="${esc(fotoSrc(u))}" style="object-position:${fotoPos(u)}" alt="">${u.startsWith("blob:") ? "" : `<button type="button" class="q" data-q="${i}">×</button><button type="button" class="e" data-e="${i}">Encuadrar</button>${i ? `<button type="button" class="p" data-p="${i}">Hacer principal</button>` : `<span class="pri">Principal</span>`}`}</div>`).join("");
}
$("#fotos").onclick = e => {
  if (e.target.dataset.e != null) { abrirEnc(+e.target.dataset.e); return; }
  if (e.target.dataset.q != null) f.imgs.splice(+e.target.dataset.q, 1);
  else if (e.target.dataset.p != null) f.imgs.unshift(f.imgs.splice(+e.target.dataset.p, 1)[0]);
  else return; cerrarEnc(); pintarFotos();
};

// ---------- encuadre de la foto (arrastrar dentro del cuadro; se guarda en el enlace como #p=x,y) ----------
const encXY = u => { const m = String(u).match(/#p=(\d{1,3}),(\d{1,3})/); return m ? [Math.min(100, +m[1]), Math.min(100, +m[2])] : [50, 50]; };
function abrirEnc(i) {
  f.enc = i; const u = f.imgs[i], [x, y] = encXY(u); f.ex = x; f.ey = y; f.iw = f.ih = 0; f.edrag = null;
  const im = new Image(), mi = i; im.onload = () => { if (f && f.enc === mi) { f.iw = im.naturalWidth; f.ih = im.naturalHeight; } }; im.src = fotoSrc(u);
  $("#encF").style.backgroundImage = `url('${fotoSrc(u)}')`; pintarEnc(); $("#enc").hidden = false; pintarFotos();
}
function cerrarEnc() { if (f) f.enc = null; $("#enc").hidden = true; }
function pintarEnc() { $("#encF").style.backgroundPosition = `${f.ex}% ${f.ey}%`; }
function guardarEnc() { if (f.enc != null && f.imgs[f.enc]) f.imgs[f.enc] = fotoSrc(f.imgs[f.enc]) + `#p=${Math.round(f.ex)},${Math.round(f.ey)}`; }
const encV = $("#encF");
encV.onpointerdown = e => { if (!f || f.enc == null) return; encV.setPointerCapture(e.pointerId); f.edrag = { x: e.clientX, y: e.clientY, ex: f.ex, ey: f.ey }; };
encV.onpointermove = e => {
  const d = f && f.edrag; if (!d || !f.iw) return;
  const r = encV.getBoundingClientRect(), k = Math.max(r.width / f.iw, r.height / f.ih), ow = f.iw * k - r.width, oh = f.ih * k - r.height, cl = n => Math.min(100, Math.max(0, n));
  if (ow > 1) f.ex = cl(d.ex - (e.clientX - d.x) / ow * 100);
  if (oh > 1) f.ey = cl(d.ey - (e.clientY - d.y) / oh * 100);
  guardarEnc(); pintarEnc();
  const t = document.querySelector(`#fotos .f.enc img`); if (t) t.style.objectPosition = `${f.ex}% ${f.ey}%`;
};
encV.onpointerup = encV.onpointercancel = () => { if (f) f.edrag = null; };
$("#encOk").onclick = () => { guardarEnc(); cerrarEnc(); pintarFotos(); };
$("#pFotos").onchange = e => { subir(e.target.files); e.target.value = ""; };
const drop = $("#drop");
["dragover", "dragenter"].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", e => subir(e.dataTransfer.files));

// ---------- guardar / cancelar ----------
async function cerrar(descartar) {
  if (descartar && f) await borrarFotos(f.nuevas);
  $("#modal").hidden = true; f = null;
}
$("#mCan").onclick = () => cerrar(true); $("#mX").onclick = () => cerrar(true);
$("#fProd").onsubmit = async e => {
  e.preventDefault(); $("#pErr").textContent = "";
  if (f.subiendo) return $("#pErr").textContent = "Espera a que terminen de subir las fotos.";
  if (!f.tallas.length && !confirm("No elegiste ninguna talla. ¿Guardar así?")) return;
  const stock = Object.fromEntries(f.tallas.map(t => [t, Math.max(0, Math.floor(+f.stock[t] || 0))]));
  const d = { grupo: $("#pGrupo").value, nombre: $("#pNombre").value.trim(), marca: $("#pMarca").value.trim(), cat: canonCat($("#pGrupo").value, $("#pCat").value), precio: calcPrecio().final,
    imgs: f.imgs, tallas: f.tallas, agotadas: f.tallas.filter(t => stock[t] === 0), stock, activo: $("#pActivo").checked };
  const cp = calcPrecio(); if (cp.pct || f.colDesc) d.precio_antes = cp.pct ? cp.normal : 0;   // solo se envía si hay descuento o la columna ya existe
  $("#mGuardar").disabled = true;
  try {
    if (f.id) await api(`/rest/v1/productos?id=eq.${f.id}`, { method: "PATCH", json: d }); else await api("/rest/v1/productos", { method: "POST", json: d });
    await borrarFotos([...f.originales, ...f.nuevas].filter(u => !d.imgs.some(x => fotoSrc(x) === fotoSrc(u))));
    f.nuevas = []; await cargar(); cerrar(false); toast("Producto guardado");
  } catch (x) { $("#pErr").textContent = "No se pudo guardar: " + x.message + (/precio_antes/.test(x.message) ? " — Falta ejecutar sql/descuentos.sql en Supabase (SQL Editor)." : ""); $("#mGuardar").disabled = false; }
};
$("#bNuevo").onclick = () => abrir(null);
iniciar();

// ---------- pasar las fotos viejas (Supabase) a Cloudflare R2: se repite hasta que no quede ninguna ----------
$("#bR2").onclick = async () => {
  if (!confirm("Esto copia las fotos de productos y banners que siguen en Supabase a Cloudflare R2 y actualiza sus enlaces. Puede tardar unos minutos y no borra nada. ¿Continuar?")) return;
  const b = $("#bR2"); b.disabled = true; let total = 0;
  try {
    for (let i = 0; i < 400; i++) {
      const r = await fotosApi({ accion: "migrar", max: 4 }); total += r.hechas; b.textContent = `Pasando fotos… ${total}`;
      if (!r.quedan || !r.hechas) { toast(r.quedan ? `Quedaron ${r.quedan} fotos sin pasar` : `Listo: ${total} fotos pasadas a R2`, !!r.quedan); break; }
    }
    cargar().catch(() => {});
  } catch (e) { toast("No se pudo pasar las fotos: " + e.message, true); }
  b.textContent = "Pasar fotos a R2"; b.disabled = false;
};
