# Kowalski — guía de trabajo

## Qué es el proyecto

Kowalski es una PWA de finanzas personales en soles peruanos basada en un presupuesto por sobres: Necesidad, Ocio y Ahorro. Reparte los ingresos según porcentajes configurables (inicial 50/30/20), controla los topes del mes y conserva el ahorro acumulado entre meses. Usa React 19, TypeScript, Vite 8, Tailwind CSS 4, Zustand, react-hook-form con zod, Firebase Auth y Firestore, Recharts, ExcelJS y vite-plugin-pwa. Las pruebas usan Vitest.

## Flujo de trabajo y reglas operativas

- **Rama:** se trabaja **solo** en `Carlos-Dev`; `master` no se toca.
- **Publicación y Git:** el agente puede ejecutar `git push` (solo a `Carlos-Dev`, nunca `master`) y `firebase deploy` cuando el trabajo esté listo y verificado, **siempre previa confirmación explícita del usuario** (sin `push` ni `deploy` automáticos). Solo se crea `git commit` cuando se pide explícitamente, añadiendo únicamente los archivos de la tarea (nunca `git add -A`).
- **Orden de despliegue:** si cambia `firestore.rules`, desplegar **reglas primero** (`firebase deploy --only firestore:rules --project kowalski-pwa`) y **hosting después** (`firebase deploy --only hosting --project kowalski-pwa`).
- **Dependencias:** nunca ejecutar `npm audit fix --force` (por ejemplo, degradaría `exceljs` a `3.4.0` y rompería la exportación XLSX). Revisar parches de a un paquete con `npm test`, `npm run lint` y `npm run build`.
- **Concurrencia entre chats:** un solo chat escribe a la vez (**Desarrollo**); el chat de **QA** es estrictamente de solo lectura.

## Convenciones e invariantes no negociables

- **Dinero:** persistir y calcular montos como **centavos enteros sin `-0` ni decimales** (`*Cents`), normalizando con `toIntCents` (`src/utils/currency.ts`). Convertir a soles solo para entrada y presentación. El reparto debe conservar exactamente el total y asignar a Ahorro el residuo de redondeo. `firestore.rules` acepta enteros guardados históricamente como `float` sin parte decimal mediante `isIntValue`.
- **Ahorro:** `savingsTotalCents` **nunca es negativo ni menor a lo asignado a metas** (`Σ allocatedCents`) en operaciones nuevas. No introducir saldos espejo: el ahorro sin asignar se calcula desde `savingsTotalCents` y las asignaciones a metas. No mover ni corregir dinero en silencio.
- **Préstamos:** un préstamo **no es ingreso** (no suma a `totalIncomeCents`, `distributedIncomeCount`, porcentajes ni `savingsTotalCents`). Los préstamos anteriores (`importedExisting: true`) no inflan `capsCents` ni `borrowedCapsCents`. El dinero prestado nunca se convierte en ahorro.
- **Topes cash-basis (ingresos reales):** `capsCents` solo refleja dinero efectivamente recibido (ingresos repartidos, traslados y excedentes heredados propios; los préstamos se llevan aparte en `borrowedCapsCents`). En `spentCents`, las compras e intereses de tarjeta se contabilizan en el mes en que ocurren y pagar la tarjeta solo reduce deuda, sin volver a contar el gasto.
- **Categorías:** usar el conjunto cerrado `"necesidad" | "ocio" | "ahorro"` definido en `src/types/transaction.ts`. Los topes y el gasto mensual de `Month` corresponden a Necesidad y Ocio; Ahorro se gestiona como acumulado. No aceptar categorías arbitrarias.
- **Meses cerrados:** los meses cerrados **no se modifican ni se reabren** en operaciones normales (excepciones explícitas: `dataDeletionMode` y asientos de ajuste `closed_month_adjustment`, que se registran en el mes abierto actual referenciando al mes cerrado).
- **Déficits:** **ningún déficit desaparece en silencio**. En el cierre se netean déficits y excedentes propios entre Necesidad y Ocio antes de aplicar la política de cierre; el faltante neto queda en `netDeficitCents` y en ventana de gracia se resuelve explícitamente (`covered_by_savings` o `carried_forward`), o se mantiene visible como `deficitResolution: "none"` en cierre automático.
- **Fechas:** ID de mes `YYYY-MM`; `transactionDate` `YYYY-MM-DD` como día declarado, por defecto hoy y seleccionable solo para un día pasado del mes actual. `localDate` (ISO) y `serverDate` (Timestamp de Firestore) registran el momento de creación. `transactionTime` puede existir en datos anteriores, pero no se captura ni guarda en registros nuevos ni se usa para mostrar una segunda hora. Las correcciones de fecha pertenecen al mes actual abierto y respetan las restricciones de operaciones vinculadas.
- **Firestore:** al añadir o modificar reglas, validar estrictamente la creación (propietario, forma, tipos, montos, fechas y estado del mes). En actualizaciones, conservar identidad y campos inmutables y limitar los campos mutables a los necesarios; las bitácoras de movimientos y asignaciones no admiten edición ordinaria. Mantener la autorización por `uid` y las excepciones explícitas del flujo de eliminación de datos. Revisar `firestore.rules` junto con cada cambio de esquema.
- **Responsabilidades:** `src/services/` concentra todas las operaciones y escrituras de Firestore (incluyendo `registerIncome` y `registerExpense`, ya migrados desde las páginas); `src/utils/` contiene cálculos y formatos puros; `src/pages/` compone las pantallas y llama a esas capas. Los modelos compartidos viven en `src/types/`.
- **Integridad y honestidad:** una operación financiera y su registro de historial relacionado se escriben de forma atómica. Antes de cambiar montos, revisar las interacciones entre mes, ahorro, metas, préstamos y tarjetas. Si un dato no se puede determinar, mostrarlo como tal en lugar de sustituirlo por cero. Para cambios de comportamiento, ejecutar `npm test`, `npm run lint` y `npm run build`.

## Estado actual (verificado contra código e historial)

- **Implementado en el código (rama `Carlos-Dev`):**
  - Autenticación y onboarding de 4 pasos con subcategorías y método de pago obligatorios (`c230b70`).
  - Reparto de ingresos, egresos y presupuestos con gate `distributedIncomeCount` y modos de cambio de % (próximo ingreso / próximo mes) (`fbb7e31`).
  - Cierre neto sin déficit perdonado y ahorro nunca negativo (`afebd73`, `8a51922`); ventana de gracia de 3 días, resumen persistido en `month.remainder` y asientos de ajuste `closed_month_adjustment` (`e74277f`); políticas de cierre configurables, zona horaria IANA (`America/Lima` por defecto) y `now()` con `VITE_FAKE_NOW` solo en `DEV` + `VITE_USE_EMULATOR="true"` (`9c747d5`).
  - Normalización `toIntCents` (sin `-0` ni decimales) e `isIntValue` en reglas (`35576c7`).
  - Diagnóstico de errores de guardado con código técnico y versión de build (`__APP_BUILD_ID__`, solo fecha/hora UTC) visible en Ajustes (`32a7aef`).
  - Dashboard sin chips redundantes y sección «Fondos para pagar» siempre visible con estado vacío (`908b9c6`, `99b17cd`), además de ahorro neto mensual.
  - Metas y fondos de ahorro; `computeMonthSavingsMetrics` descuenta `month.remainder.coveredBySavingsCents` en el mes cerrado desde `5702b79`.
  - Cuadre contable de «Cierre de mes»: motor puro `src/utils/closingReconciliation.ts` (`b036315`, `4e663ff` — exige `differenceCents`, ambas `envelopeGaps` y `untrackedSavingsCents` en `0`), cargador puntual sin caché `src/services/closingDetailService.ts` (`641b30e`), pantalla en `mode="detailed"` con 2 tarjetas visibles y detalle `<details>` plegado (Ahorro/traslados y bloque violeta condicional de préstamos), etiqueta `Ahorro acumulado total · a hoy` y corrección del fallback legacy en ambos modos (`0cf173c`). Proyección con `closingPolicy` (`9d06886`) y zona horaria del perfil en `CloseMonth.tsx` (`6952e20`).
  - Préstamos con cuotas, pagos confirmados e importación de préstamos anteriores (`importedExisting`, `fc1958f`) sin inflar sobres.
  - Tarjetas revolventes con seguimiento manual de compras, estados de cuenta y pagos (si la deuda supera la línea, muestra aviso y «Exceso» sin bloquear); además TEA anual opcional (`annualRateBps`, `0..50000`), motor puro `src/utils/creditCardRevolving.ts` (`b5a7684`, conversión efectiva `TEA → TEM` SBS Perú, estimación referencial de interés del siguiente ciclo y plan de cuotas en sistema francés), persistencia opcional de `annualRateBps` y `revolvingPlan` con validación estricta en `firestore.rules` (`1a6f4fd`) e interfaz en `CreditCards.tsx` (`2375906`).
  - Próximos vencimientos: motor puro `src/utils/upcomingDueDates.ts` (`0fa54b7`, `515743a` — cuotas de préstamos, estados de cuenta, cortes/vencimientos estimados anclados y planes guardados como guía sin doble conteo), tarjeta compacta `src/components/UpcomingDueCard.tsx` en `Dashboard.tsx` (0 lecturas extra en Firestore), ruta lazy `/upcoming` (`src/pages/UpcomingDueDates.tsx`) y corrección del aviso de estado de tarjeta vencido con mínimo cubierto (`6c6c4d8`).
  - Plantillas de gastos, sugerencias con confirmación, etiquetas opcionales, períodos personalizados en Análisis, objetivos mensuales por subcategoría (informativos), temas manuales y flujos de reinicio/eliminación de datos.
  - Exportación: CSV de tabla plana con punto y coma (`427024c`) y XLSX con 4 hojas (`Resumen`, `Movimientos`, `Presupuesto vs Real`, `Matriz Anual`) (`427024c`, `63da678`, `08e6443`).
  - Seguridad e higiene reciente: `allowScripts` rechaza `protobufjs` (`7b6b73b`); parches de `react-router-dom` (`5f03ac7`), `zod` (`b764c24`) y `es-toolkit` (`f1d87ab`); `.gitignore` cubre `.env.*` (excepto `!.env.example`), `*.pem` y `*.key` (`d2bdc79`).
- **Servicios y pantallas:** `RegisterIncome.tsx` y `RegisterExpense.tsx` ya no tienen escrituras en línea; delegan en `src/services/transactionService.ts`, `loanService.ts` y `creditCardService.ts`. El campo de perfil `closingNotification` y el código muerto anterior (`getOrCreateMonth`, `registerIncomeSplit`, `getUserProfile`) fueron eliminados.
- **Pruebas y entorno local:** **375 pruebas unitarias** (en 45 archivos) + **432 pruebas de integración/emulador** en 5 suites (`monthTransactionRules`: 159, `userLastClosedMonthRules`: 73, `loanCardLocalRules`: 114, `loanCardLinkedRules`: 83, `accountDataService`: 3). El entorno local usa Node 24, npm 11, Firebase CLI 16.0.1 y JDK 25 LTS (verificado en el código de `firebase-tools@16.0.1`: `lib/emulator/commandUtils.js:479` fija `MIN_SUPPORTED_JAVA_MAJOR_VERSION = 25` y `lib/emulator/controller.js:184` rechaza versiones anteriores).
- **Publicación y reglas en producción:**
  - Las `firestore.rules` publicadas en producción (`kowalski-pwa`) se desplegaron el **2026-12-30** desde `Carlos-Dev` en el commit `1a6f4fd`.
  - Hosting (`https://kowalski-pwa.web.app`) desplegado el **2026-12-30** desde `Carlos-Dev` en el commit `6c6c4d8`.

## Pendientes conocidos

- **Validación manual tras iniciar sesión** en la versión publicada en Hosting.
- **Monitoreo de errores (Sentry).**
- **Protección financiera completa de `users`, `loans` y `creditCards`:** delimitada por los riesgos aceptados siguientes (pendiente de backend futuro).

## Riesgos financieros aceptados en `firestore.rules`

Estas limitaciones corresponden a las reglas, no a los servicios normales, que escriben sus documentos relacionados de forma atómica. La autorización por `uid` sigue vigente: el riesgo es la manipulación de los datos propios mediante escrituras directas. No interpretar la validación local de forma como garantía de correspondencia financiera.

- **Préstamos:** `paidCents` y `borrowedAvailableCents` siguen modificables directamente dentro de sus límites actuales, sin demostrar un pago, gasto financiado o reversión real. La validación exacta general de estos saldos se pospone al backend futuro; esto no elimina las comprobaciones exactas en operaciones vinculadas, como la reversión de un pago desde Historial.
- **Cuotas de préstamos:** en creaciones o cambios de `installments` se valida únicamente que sea una lista de 1–360 elementos; las actualizaciones conservan la longitud existente. No se validan los campos/tipos de cada elemento ni su correspondencia con pagos reales o asignaciones (límite de expresiones de Firestore Rules). Los datos legacy que no cambian se conservan.
- **Varios préstamos en el mismo lote:** la validación exacta es por préstamo, no una suma de todas las operaciones del lote. Dos altas de S/100 pueden presentar dos recibos nuevos y superar individualmente la validación contra el mismo aumento mensual de S/100. Los servicios normales realizan cada alta/cancelación por separado.
- **Tarjetas:** `currentDebtCents` sigue modificable directamente como entero no negativo, sin demostrar compra, intereses, pago o reversión. Su validación exacta general queda pendiente del backend futuro. Se conservan las comprobaciones exactas existentes al crear/revertir transacciones vinculadas.
- **Estado activo de tarjeta:** la forma y correspondencia de `activeStatement`/`lastStatementClosingDate` con `statements` no prueban un pago real ni acreditan toda la transición. Es posible escribir valores de pago inventados pero coincidentes en el estado y su resumen, quitar ambos campos opcionales, o seleccionar otro estado existente coincidente. Al cancelar, las reglas no garantizan identificar el predecesor inmediato.
- **Pagos y saldos de estados de cuenta:** `statements.paidCents` sigue sin acreditar un pago real relacionado. Crear/borrar pagos de tarjeta no demuestra el ajuste exacto de deuda ni de `statementAppliedCents` frente al saldo del estado. Los servicios sí aplican estos ajustes; la garantía financiera completa queda pendiente.
- **Cancelación de estados y pagos relacionados:** exigir estado activo, `paidCents == 0`, mes abierto y reversión del cargo no demuestra ausencia absoluta de pagos relacionados si otro pago redujo solo deuda con aplicación cero al estado. Las reglas no pueden enumerar esa subcolección; se acepta esta limitación.

## Decisiones de diseño acordadas

- **Objetivos mensuales por subcategoría:** es el término visible para los límites opcionales e informativos; suman consumo propio, con préstamo y con tarjeta, sin volver a contar pagos de deuda. Alertan sin bloquear ni cambiar porcentajes, topes o saldos.
- **Línea de tarjeta:** es independiente del disponible de Necesidad y Ocio; excederla genera un aviso y no bloquea la compra. Los intereses y cargos son gasto de Necesidad; pagar la tarjeta solo reduce deuda, sin volver a contar el gasto.
- **Plantillas y sugerencias:** las plantillas solo rellenan el formulario y nunca predeterminan un préstamo o tarjeta; las sugerencias de categoría requieren confirmación del usuario. Ninguna registra gastos automáticamente.
- **Etiquetas:** son opcionales y deben aportar filtros útiles en Historial y Análisis.
- **Períodos personalizados:** quincenas o rangos según fecha de pago solo cambian la vista de Análisis; el mes contable permanece igual.
- **Geolocalización:** no se incorpora al registro de gastos.
- **Onboarding:** basta una fuente de ingresos, aunque no sea fija. Sin ingresos fijos, la referencia estimada es opcional, solo calcula el mínimo de Necesidad y no se guarda; sin base, el mínimo figura como no calculable.
- **Temas:** Claro, Oscuro neutro y Oscuro azulado se eligen manualmente; no hay selección automática por dispositivo.
- **Tono de avisos:** ámbar indica una advertencia que no bloquea el registro; rojo se reserva para errores o bloqueos reales.
- **Claridad de avisos:** los avisos informativos deben aclarar que el objetivo o aviso en sí no afecta saldos ni bloquea la operación.

## Documentación de referencia

- [Flujo de trabajo y pendientes](docs/FLUJO.md): guía simple de chats (Planificador, Desarrollo, QA), ciclo de trabajo, lista de revisión QA, plantillas, comandos de deploy y orden de pendientes.
- [Arquitectura y decisiones técnicas](docs/ARQUITECTURA.md): modelo de datos, invariantes financieras, responsabilidades de servicios, pantallas, reglas y despliegue. Consultar su sección de invariantes antes de tocar dinero; comprobar los detalles contra el código actual.
- [Ahorro mensual y fechas](docs/ahorro-mensual-fechas.md): detalle del cálculo de ahorro neto mensual y manejo de fechas declaradas.
- [Requisitos completos](docs/requisitos_completos.txt): requisitos y propuestas históricas, incluido un diseño alternativo de cierre de mes. Usarlo como antecedente funcional y verificar qué parte existe antes de implementarla o describirla como terminada.
