# Cómo trabajar en Kowalski (guía simple)

Esta guía sirve para avanzar paso a paso sin necesitar ayuda externa ni saber finanzas o Git a fondo.

---

## 1. Qué chat usar y para qué

Hay **3 chats** con trabajos separados (para que no se pisen entre sí):

| Chat | Modelo sugerido | ¿Puede editar archivos? | Para qué sirve |
| --- | --- | --- | --- |
| **Planificador** | Neon High (o **Claude Sonnet 5.5 / Opus 5.5** si aparecen en el selector) | **No** (solo lee) | Entiende lo que quieres, elige **un** pendiente y redacta **UNA** instrucción clara para Desarrollo. |
| **Desarrollo** | Helium Alto | **Sí** (el único) | Hace el cambio en el código, corre pruebas, crea **un** commit cuando se le pide y puede ejecutar `git push` o `firebase deploy` previa confirmación. |
| **QA** | Neon High (o **Claude Sonnet 5.5 / Opus 5.5** si aparecen en el selector) | **No** (solo lee) | Revisa lo que hizo Desarrollo y dice si está **APTO** o si hay que corregir algo. |

- **Si el cambio toca `firestore.rules` o cálculos de dinero:** usar **Carbon** si está disponible en el selector.
- **Regla de oro:** solo **un** chat escribe a la vez (Desarrollo). Nunca tengas dos chats editando el repo.

### Cómo hablar con el Planificador
No necesitas escribir perfecto ni usar palabras técnicas. Puedes explicarle con tus palabras o dictándole. Antes de redactar una instrucción, el Planificador debe:
1. Repetirte en palabras simples qué entendió.
2. Preguntarte **una cosa a la vez** si falta algún detalle.
3. Esperar tu **"sí"** antes de redactar la instrucción.
4. No inventar ni asumir lo que no dijiste.

---

## 2. El ciclo de cada cambio

1. **Planificar:** le cuentas al Planificador qué quieres o cuál sigue en la lista.
2. **Aprobar:** lees su resumen, respondes si pregunta algo y dices **"sí"**.
3. **Desarrollar:** pegas la instrucción en **Desarrollo**. Al terminar, te entrega el commit y el resultado de las pruebas.
4. **Revisar (QA):** pides a **QA** que revise **el diff y el código real** (no solo el informe de Desarrollo).
5. **Subir cambios (push):** cuando QA diga **APTO**, el agente puede proponerte y ejecutar `git push` a `Carlos-Dev` **siempre tras tu confirmación explícita** (también puedes hacerlo con **GitHub Desktop**; nunca `master`).
6. **Publicar (deploy):** solo se publica **después** de que QA apruebe y tú lo confirmes; el agente puede ejecutar el deploy de Hosting (y de `firestore.rules` primero si cambiaron) siguiendo los pasos del punto 6.

---

## 3. Lista de revisión para QA

Antes de dar **APTO**, QA debe comprobar:
- Que exista una **prueba que fallaba antes del arreglo** y ahora pasa.
- Cuando algo debe "cuadrar" (entradas = salidas), que **los dos lados se calculen por separado**, sin forzar ni ocultar diferencias.
- Que haya pruebas con **casos trampa**: errores que se compensan entre sí (por ejemplo `+50` y `-50`), signos invertidos o montos repetidos.
- Que todo el dinero esté en **centavos enteros y sin `-0`**.
- Que **nunca se inventen datos** ni se cambie un dato faltante por `0` (si no se sabe, se muestra `"No disponible"` o `null`).
- Que si se cambió un **fixture** (datos de ejemplo de una prueba), quede explicado **por qué** el dato anterior era incorrecto.
- Una lista clara de **qué quedó sin comprobar** (por ejemplo, algo que solo se puede probar en el celular real).

---

## 4. Cuándo parar y preguntarte

Desarrollo debe **detenerse y preguntarte antes de seguir** si aparece cualquiera de estas situaciones:
- **Hay que cambiar `firestore.rules`:** son el "candado" de la base de datos. Un error ahí puede bloquear la app o dejar datos mal protegidos.
- **Hay que borrar datos o archivos:** lo borrado puede no recuperarse.
- **Hay que instalar dependencias nuevas o actualizar paquetes grandes:** puede romper cosas que hoy funcionan o traer código de terceros que no revisaste (nunca usar `npm audit fix --force`).
- **El resultado no coincide con lo esperado** (por ejemplo, una prueba falla o un monto no cuadra): es señal de un problema real; no conviene taparlo.

Siempre debe explicarte **qué riesgo hay en palabras simples** y esperar tu decisión.

---

## 5. Plantillas de instrucción

### Para Desarrollo (pegar al final de cada tarea)
```text
Rama Carlos-Dev. [Describe aquí UNA tarea concreta.]

No toques firestore.rules ni monthService.ts [quitar solo si la tarea lo pide].
Corre npm test, npm run lint y npm run build.

COMMIT: solo si npm test, lint y build pasan. Confirma que la rama es Carlos-Dev. Con git add agrega únicamente los archivos de la tarea (nunca git add -A; excluye *-debug.log y temporales). Un solo git commit con el mensaje exacto "[Tema: resumen corto]", sin líneas adicionales. No hagas push ni deploy sin confirmación explícita mía (cuando esté apto, consúltame antes de subir o publicar). Reporta el hash y los archivos.
FORMATO DE ENTREGA: si el informe es muy extenso o lleva tablas, guárdalo como .md en D:\informes-kowalski\ (fuera del repo, sin commit) y en el chat dame solo la ruta y un resumen de máximo 10 líneas; si es corto, en el chat.
```

### Para QA (solo lectura)
```text
Revisión QA de SOLO LECTURA en Kowalski (rama Carlos-Dev). No modifiques nada ni hagas commit, push ni deploy.

Revisa el diff y el código real (no solo el informe de Desarrollo) de [commit o rango].
Usa la lista de revisión de docs/FLUJO.md (prueba que falla antes del arreglo, dos lados calculados por separado, casos que se compensan o signo invertido, centavos enteros sin -0, nunca inventar datos, fixtures justificados y qué quedó sin comprobar).
Di claramente si está APTO o NO APTO para push/deploy.

FORMATO DE ENTREGA: si el informe es muy extenso o lleva tablas, guárdalo como .md en D:\informes-kowalski\ (fuera del repo, sin commit) y en el chat dame solo la ruta y un resumen de máximo 10 líneas; si es corto, en el chat.
```

---

## 6. Cómo publicar (deploy) en PowerShell

Solo publica **después** de que QA diga **APTO** y el usuario confirme. Puede ejecutarlo el agente (con confirmación explícita) o el usuario manualmente.
Corre **un comando por línea**. Si cualquiera falla, **detente** y no ejecutes el siguiente.
Si cambió `firestore.rules`, **las reglas van siempre primero** y **hosting después**.

```powershell
# 1. Ir a la carpeta del proyecto
cd "D:\kowalski-(programa)"

# 2. Actualiza la referencia remota (`git fetch origin` o "Fetch origin" en GitHub Desktop) antes de correr git status.
#    Luego confirma que estás en Carlos-Dev, limpio y sincronizado con origin/Carlos-Dev
#    (debe decir: "On branch Carlos-Dev", "up to date with 'origin/Carlos-Dev'" y "nothing to commit, working tree clean")
git status

# 3. Limpiar variables de emulador en esta terminal
Remove-Item Env:VITE_USE_EMULATOR -ErrorAction SilentlyContinue
Remove-Item Env:VITE_FAKE_NOW -ErrorAction SilentlyContinue

# 4. Comprobar que ningún archivo .env* las defina (no debe mostrar ninguna línea)
Select-String -Path ".env*" -Pattern "VITE_USE_EMULATOR|VITE_FAKE_NOW"

# 5. Probar y compilar (uno por línea; si uno falla, parar)
npm test
npm run lint
npm run build
```

### Solo si cambió `firestore.rules` (si NO cambió, salta al paso de Hosting)

1. **Pruebas de emulador en verde (obligatorio):** no publiques reglas si alguna de las 5 suites de emulador falla o no se corrió.
2. **Respaldo obligatorio de las reglas publicadas (fuera del repo):**
   - Abre **Firebase Console → proyecto `kowalski-pwa` → Firestore Database → Reglas**.
   - Copia **todo** el texto de las reglas que **hoy están publicadas** en la nube (no copies tu archivo local `firestore.rules`).
   - Guárdalo fuera del repo en `D:\informes-kowalski\firestore-rules-publicadas-YYYY-MM-DD.txt` (cambiando `YYYY-MM-DD` por la fecha de hoy).
3. **Publica las reglas nuevas:**
   ```powershell
   firebase deploy --only firestore:rules --project kowalski-pwa
   ```
   - Revisa la salida: **NO debe decir `"already up to date"`**. Si lo dice, detente y revisa que guardaste el archivo `firestore.rules` correcto antes de continuar.
4. **Cómo volver atrás si algo sale mal:**
   - Abre tu respaldo `D:\informes-kowalski\firestore-rules-publicadas-YYYY-MM-DD.txt`, copia todo, pégalo en **Firebase Console → Firestore Database → Reglas** y pulsa **Publicar**. (También puedes restaurar la versión anterior desde el historial de la pestaña *Reglas* en la consola.)

### Publicar la app (Hosting)

```powershell
firebase deploy --only hosting --project kowalski-pwa
```

---

## 7. Pendientes en orden

Estado verificado de reglas: **las `firestore.rules` publicadas en producción (`kowalski-pwa`) se desplegaron el 2026-12-30 (`1a6f4fd`).**

### Completado recientemente
- **Cuadre de «Cierre de mes» (Pasos 1–4 completados y publicados en Hosting el 2026-12-29, `0cf173c`):** motor puro `closingReconciliation.ts` (`b036315`, `4e663ff`), cargador puntual sin caché `closingDetailService.ts` (`641b30e`), pantalla de cierre con 2 tarjetas visibles + detalle plegado y corrección del fallback legacy (`0cf173c`), y actualización documental (`f81e904`).
- **Tarjetas revolventes (Pasos 1–4 completados y publicados reglas + Hosting el 2026-12-30):** motor puro `creditCardRevolving.ts` (`b5a7684`, TEA → TEM SBS Perú, estimación de interés y plan de cuotas en sistema francés), persistencia + reglas en `firestore.rules` (`1a6f4fd`), interfaz en `CreditCards.tsx` (`2375906`), y actualización documental en `AGENTS.md`, `docs/ARQUITECTURA.md` y `docs/FLUJO.md`.
- **Próximos vencimientos (completado y publicado en Hosting el 2026-12-30, `6c6c4d8`):** motor puro `upcomingDueDates.ts` (`0fa54b7`, `515743a`), tarjeta compacta `UpcomingDueCard.tsx` en `Dashboard.tsx` (0 lecturas extra y corrección del aviso de estado vencido con mínimo cubierto), pantalla lazy `/upcoming` (`UpcomingDueDates.tsx`, `6c6c4d8`) y actualización documental.

### Siguientes pasos en orden (pendientes de `AGENTS.md`)
1. Validación manual en el celular tras iniciar sesión en la versión publicada.
2. Monitoreo de errores (Sentry).
3. Protección financiera completa de `users`, `loans` y `creditCards` (riesgos aceptados en `firestore.rules`, para un backend futuro).

### Después (ideas de plantillas del informe)
Orden recomendado según `D:\informes-kowalski\auditoria-2026-12-27-publicacion-cierre-plantillas.md`:
1. **Meses de cobertura del fondo de emergencia**.
2. **Gastos hormiga**.
3. **Vista anual categoría × mes** (reutilizando `buildAnnualMatrix` del Excel).
4. **Historial de ahorro acumulado**.
5. **Plan de pago de deudas**.

### Otros pendientes y mejoras
*(Verificados contra el código actual: ninguno está hecho todavía.)*
- **Hora opcional de operación (`transactionTime` `"HH:mm"`):** cambia `firestore.rules` (hoy no la admite en registros nuevos), compatible hacia atrás, con pruebas de emulador; luego columna en exportaciones.
- **UX:**
  - Etiqueta `"Reparto inicial (mixto)"` con un solo ingreso (`isMixedInitialSplit` en `src/utils/distribution.ts:56-71` no exige 2+ ingresos).
  - `formatTime24` en zona del perfil / Lima (`History.tsx:541` la llama sin `timeZone`; en exportación ya pasa `timeZone`).
  - Explicar los tres sobres de forma clara.
  - Editar nombre de préstamo (revisar `firestore.rules` y coherencia con recibo/egresos vinculados).
- **39 usos de fecha sin zona horaria:** ver lista completa en `D:\informes-kowalski\cierre-zona-horaria-2026-12-28.md` (32 sin argumentos + 7 con 1 argumento).
- **Seguridad restante:** `websocket-driver`, `protobufjs`, `firebase` 13. Nunca `npm audit fix --force`.
- **Pruebas manuales del usuario:** Matriz Anual, XLSX y CSV en Google Sheets, préstamo anterior y borrar préstamo de prueba.
- **Al final:** unir `Carlos-Dev` a `master` con GitHub Desktop.
- **Solo si hace falta:** recalcular mes completo y deuda de tarjeta sin cubrir.

### Fuera de alcance
- Multiusuario, inversiones, jubilación, calculadoras sueltas y notificaciones push.

---

## 8. Qué quiero que sea Kowalski

*(Sección viva: lo ya documentado sale de `AGENTS.md` y `docs/ARQUITECTURA.md`.)*

### Ya definido y documentado
- Una **app personal de finanzas en soles peruanos (S/)** instalable en el celular (PWA).
- Funciona con **presupuesto por sobres**: Necesidad, Ocio y Ahorro, repartiendo ingresos según tus porcentajes (inicial 50/30/20).
- **Dice la verdad sobre el dinero:** si un dato falta, lo muestra como `"No disponible"` en vez de inventar un cero; ningún déficit desaparece en silencio; un préstamo nunca se disfraza de ingreso ni de ahorro.
- **Control manual y sin sorpresas:** las plantillas solo rellenan el formulario, las sugerencias piden confirmación, los avisos informativos (ámbar) no bloquean y el rojo queda para errores o bloqueos reales.
- **Exportación clara:** CSV y Excel listos para entender y revisar fuera de la app.
- **Privacidad y simpleza:** sin geolocalización y con temas manuales (Claro, Oscuro neutro, Oscuro azulado).

### Falta preguntarme (para que el Planificador me lo pregunte de a uno)
- ¿Kowalski es **solo para mí** o en el futuro quiero que la usen **otras personas** (por ejemplo familia o público)?
- ¿Qué es lo que **más quiero resolver** en mi día a día con la app (no gastar de más, ahorrar más, salir de deudas o tener claridad al cerrar el mes)?
- ¿Qué funciones **no** quiero nunca en la app (para no complicarla)?
- ¿Estoy dispuesto a pasar algún día al **plan de pago de Firebase (Blaze)** o quiero mantenerla siempre dentro del plan gratis (**Spark**)?
