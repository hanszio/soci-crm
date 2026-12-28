"""Genera docs/esquemas/respuestas.html — cómo arma Soci cada respuesta."""
from pathlib import Path
INK, MUTED, ACC, TINT, PAPER, LINE = "#101a33", "#4a5875", "#0d5bff", "#ebf1ff", "#ffffff", "#8b99b5"
F = "font-family=\"Archivo, 'Helvetica Neue', Arial, sans-serif\""

def text(x, y, s, size=14, w=400, c=INK, a="middle"):
    return f'<text x="{x}" y="{y}" {F} font-size="{size}" font-weight="{w}" fill="{c}" text-anchor="{a}">{s}</text>'

def box(x, y, w, h, name, subs=(), kind="step"):
    fill, stroke = {"focal": (TINT, ACC), "step": (PAPER, INK), "end": ("#eef1f7", INK), "off": ("#f6f7fa", LINE)}[kind]
    rx = h // 2 if kind == "end" else 6
    cx, cy = x + w // 2, y + h / 2
    top = cy + 5 - 8 * len(subs)
    out = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{1.6 if kind == "focal" else 1}"/>'
    out += text(cx, top, name, 15, 600)
    return out + "".join(text(cx, top + 17 * (i + 1), s, 12, 400, MUTED) for i, s in enumerate(subs))

def diamond(cx, cy, hw, hh, l1, l2):
    return (f'<polygon points="{cx},{cy-hh} {cx+hw},{cy} {cx},{cy+hh} {cx-hw},{cy}" fill="{PAPER}" stroke="{INK}"/>'
            + text(cx, cy - 3, l1, 14, 600) + text(cx, cy + 15, l2, 14, 600))

def arrow(d, acc=False):
    return f'<path d="{d}" fill="none" stroke="{ACC if acc else MUTED}" stroke-width="{1.8 if acc else 1.2}" marker-end="url(#{"aa" if acc else "a"})"/>'

def label(x, y, s):
    return f'<rect x="{x-14}" y="{y-13}" width="28" height="17" rx="2" fill="{PAPER}"/>' + text(x, y, s, 12, 600, MUTED)

def svg(slug, w, h, title, desc, body):
    m = "".join(f'<marker id="{i}" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 0, 8 3, 0 6" fill="{c}"/></marker>' for i, c in (("a", MUTED), ("aa", ACC)))
    m = m.replace('id="a"', f'id="{slug}-a"').replace('id="aa"', f'id="{slug}-aa"')
    body = body.replace("url(#aa)", f"url(#{slug}-aa)").replace("url(#a)", f"url(#{slug}-a)")
    return (f'<div class="diagram-container"><svg viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="{slug}-title {slug}-desc">'
            f'<title id="{slug}-title">{title}</title><desc id="{slug}-desc">{desc}</desc><defs>{m}</defs><rect width="100%" height="100%" fill="{PAPER}"/>{body}</svg></div>')

d1 = "".join([
    arrow("M280 72 V104"), arrow("M280 216 V264"), arrow("M280 376 V424"), arrow("M280 536 V584"),
    arrow("M440 160 H560"), arrow("M440 320 H560", True), arrow("M440 480 H560"),
    arrow("M420 620 H560"), arrow("M700 516 V584"), arrow("M840 320 H888 Q896 320 896 328 V612 Q896 620 888 620 H840", True),
    label(302, 246, "sí"), label(302, 406, "no"), label(302, 566, "no"),
    label(500, 146, "no"), label(500, 306, "sí"), label(500, 466, "sí"),
    box(140, 24, 280, 48, "El cliente escribe", kind="end"),
    diamond(280, 160, 160, 56, "¿Le toca", "contestar a la IA?"),
    diamond(280, 320, 160, 56, "¿Solo pide un programa", "por sus días?"),
    diamond(280, 480, 160, 56, "¿Hay una respuesta", "ya preparada?"),
    box(560, 124, 280, 72, "Queda para tu equipo", ["pidió un asesor, IA apagada", "o pasaron más de 24 horas"], "off"),
    box(560, 284, 280, 72, "Sale el PDF directo", ["en su idioma, con una pregunta", "de fecha y personas"], "focal"),
    box(560, 444, 280, 72, "Sale lo preparado", ["frase, ficha, archivo u horario,", "sin que la IA redacte"]),
    box(140, 584, 280, 72, "La IA redacta", ["con tu información", "(detalle en el esquema 2)"]),
    box(560, 584, 280, 72, "Llega por WhatsApp", ["en nombre de Herminia"], "end"),
])
d2 = "".join([
    text(152, 24, "Lo que recibe", 13, 600, MUTED),
    arrow("M272 72 H332 Q340 72 340 80 V155 Q340 163 348 163 H376"),
    arrow("M272 152 H308 Q316 152 316 160 V174 Q316 182 324 182 H376"),
    arrow("M272 232 H308 Q316 232 316 224 V210 Q316 202 324 202 H376"),
    arrow("M272 312 H332 Q340 312 340 304 V229 Q340 221 348 221 H376"),
    arrow("M576 192 H640"), arrow("M784 228 V268"), arrow("M784 340 V380"),
    box(32, 40, 240, 64, "Tu información", ["fichas, web e instrucciones"]),
    box(32, 120, 240, 64, "Tus itinerarios", ["cuáles hay y cuáles ya envió"]),
    box(32, 200, 240, 64, "La conversación", ["últimos 20 mensajes y su File"]),
    box(32, 280, 240, 64, "La forma de hablar", ["idioma, trato, saludo, calidez"]),
    box(376, 144, 200, 96, "La IA redacta", ["corto, cálido", "y sin inventar"], "focal"),
    box(640, 156, 288, 72, "Reglas fijas", ["montos, promesas y enlaces", "sin respaldo (hoy solo anota)"]),
    box(640, 268, 288, 72, "Jev compara con tus datos", ["si un dato no tiene respaldo, sale", "«lo confirmo con el equipo»"]),
    box(640, 380, 288, 64, "Sale en 1 a 3 mensajes", ["con pausas, como una persona"], "end"),
])
CSS = """*{box-sizing:border-box;margin:0}body{font:16px/1.55 Archivo,'Helvetica Neue',Arial,sans-serif;background:#fff;color:#101a33;padding:40px 20px 64px}
main{max-width:1000px;margin:auto}h1{font-size:34px;line-height:1.1;letter-spacing:-.02em;margin-bottom:12px}h2{font-size:22px;margin:52px 0 6px}p{max-width:68ch;color:#33405c}
.diagram-container{overflow-x:auto;margin-top:16px}svg{width:100%;min-width:760px;display:block}
.chat{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 28px;margin-top:20px;align-items:center}
.m{background:#ebf1ff;border-radius:6px;padding:12px 16px}.m.in{background:#eef1f7}.why b{display:block}.why{color:#33405c;font-size:15px}
@media(max-width:640px){.chat{grid-template-columns:1fr}.why{margin-bottom:14px}}@media print{.diagram-container{overflow:visible}svg{min-width:0}}"""
html = f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Cómo responde Soci</title><style>{CSS}</style></head><body><main>
<h1>Cómo arma Soci cada respuesta</h1>
<p>Primero busca una respuesta ya preparada. La IA solo redacta cuando no la hay. Ejemplo: Andean Treks, versión local.</p>
<h2>1. Quién contesta</h2><p>Las tres preguntas se hacen en este orden, con cada mensaje.</p>
{svg("quien", 960, 680, "Quién contesta cada mensaje", "Tres decisiones en orden: si le toca a la IA, si pide un programa por días, si hay respuesta preparada; si no, la IA redacta.", d1)}
<h2>2. Cuando la IA redacta</h2><p>Tiene orden de usar solo lo que recibe a la izquierda. Antes de salir, el texto pasa por dos revisiones.</p>
{svg("redacta", 960, 468, "Cómo redacta la IA", "Cuatro fuentes entran a la IA; su texto pasa por reglas fijas y por Jev antes de salir en uno a tres mensajes.", d2)}
<h2>3. Cómo queda un mensaje</h2><p>Prueba real en local con el texto de tu anuncio.</p>
<div class="chat">
<div class="m in">Olá! Gostaria de saber mais sobre o pacote de 7 dias e 6 noites no Peru.</div><div class="why"><b>Pedido</b>Detecta portugués, 7 días y 6 noches.</div>
<div class="m">Olá! Quem fala é Herminia, da equipe Andean Treks</div><div class="why"><b>Saludo</b>Solo en el primer mensaje. Varía entre los que configuraste.</div>
<div class="m">Que alegria receber seu contato! Aqui está o roteiro completo, dia a dia.<br><b>Pacote - Cusco 7D-6N.pdf</b></div><div class="why"><b>Lo que pidió</b>El PDF exacto. Si esa duración no existe, no manda otro: la IA lo dice y ofrece la más cercana.</div>
<div class="m">Para quando você está pensando em viajar, e quantas pessoas são?</div><div class="why"><b>Una pregunta</b>Fecha y personas, para poder cotizar.</div>
</div></main></body></html>"""
Path(__file__).with_name("respuestas.html").write_text(html, encoding="utf-8")
