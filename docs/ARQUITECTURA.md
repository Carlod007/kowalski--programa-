# Kowalski — Documentación técnica

Documento de referencia para retomar el proyecto sin contexto previo. Describe
qué hace la aplicación, cómo está construida, y **por qué** cada decisión
importante se tomó así. La sección de invariantes es la más valiosa: explica
las reglas que no se deben romper.

Última actualización: diciembre 2026 (verificado contra rama `Carlos-Dev`).

---

## 1. Qué es

PWA de finanzas personales que aplica **presupuesto por sobres** con tres
categorías de porcentaje configurable:

| Categoría | Qué es | Tope mensual y cierre |
|---|---|---|
| **Necesidad** | Gastos indispensables | Sí; al cerrar el mes, el excedente propio neto sigue `closingPolicy.necesidadSurplus` (por defecto hereda todo al mes siguiente) |
| **Ocio** | Gasto discrecional | Sí; al cerrar el mes, el excedente propio neto sigue `closingPolicy.ocioSurplus` (por defecto pasa al acumulado de Ahorro) |
| **Ahorro** | Acumulación | No; es acumulado entre meses |

Cada ingreso se reparte automáticamente entre las tres según los porcentajes
del usuario (por ejemplo 50/30/20). Necesidad y Ocio funcionan como topes de
gasto del mes; Ahorro se acumula indefinidamente y solo baja al comprar una
meta, retirar de un fondo, trasladar excedente, pagar deuda desde Ahorro o
cubrir un déficit neto al confirmar el cierre en ventana de gracia. En el
cierre de mes, los déficits propios entre Necesidad y Ocio se compensan entre
sí antes de aplicar la política de cierre (y el remanente prestado continúa
separado en su misma categoría).

Moneda: soles peruanos (S/). **Todo el dinero se guarda como enteros en
centavos sin `-0` ni decimales** (`toIntCents`).

---

## 2. Stack

- **React 19** + **TypeScript 6** + **Vite 8**
- **Tailwind CSS v4** (sin archivo de configuración; se usa `@import "tailwindcss"`)
- **Firebase**: Auth (email/contraseña) + Firestore (`firebase` `^12.15.0`)
- **Zustand** para el estado de sesión (`authStore`)
- **react-hook-form** + **zod** (`^4.6.7`) en formularios
- **react-router-dom** (`^7.18.8`) para rutas SPA
- **Recharts** (`^3.8.1`) para gráficos
- **ExcelJS** (`4.4.0`) para exportación `.xlsx` (no usar `npm audit fix --force`, degradaría a `3.4.0`)
- **vite-plugin-pwa** (Workbox) para instalación y actualizaciones
- **Vitest** (`4.1.11`) para pruebas unitarias y de emulador
- **lucide-react** para iconos (el resto son SVG propios)
- **Entorno local verificado:** Node 24, npm 11, Firebase CLI `16.0.1` (requiere **JDK 25+** para emuladores). `package.json` define `allowScripts` rechazando `"protobufjs": false`.

### Comandos

```bash
npm run dev      # desarrollo
npm test         # pruebas unitarias una vez (las de emulador se omiten sin flags)
npm run test:watch
npm run lint
npm run build    # tsc -b && vite build (inyecta __APP_BUILD_ID__ en UTC)
```

### Desarrollo manual contra Firebase Emulators

`src/lib/firebase.ts` incluye soporte opcional de emulador controlado por
`VITE_USE_EMULATOR=true`, activo **únicamente** cuando `import.meta.env.DEV` es
verdadero (nunca se activa en el build de producción).

Comandos en dos terminales (PowerShell en Windows):

```powershell
# Terminal 1 — Levantar emuladores de Auth (9099) y Firestore (8080)
$env:JAVA_TOOL_OPTIONS="-Duser.language=en -Duser.country=US"
firebase emulators:start --only auth,firestore --project kowalski-pwa

# Terminal 2 — Levantar la PWA conectada a los emuladores locales
$env:VITE_USE_EMULATOR="true"
# (Opcional) Simulación de fecha para pruebas manuales de cierre y gracia:
# $env:VITE_FAKE_NOW="2026-11-04T10:00:00"
npm run dev
```

#### Simulación de fecha (`VITE_FAKE_NOW`)

Para pruebas manuales de cierre de mes, ventana de gracia y transiciones
cronológicas, `src/utils/date.ts` expone `now()`, que respeta `VITE_FAKE_NOW`
**únicamente** cuando `import.meta.env.DEV` es verdadero y
`VITE_USE_EMULATOR="true"`. Un build de producción ignora siempre esta variable.

### Estructura

```
src/
  components/    Piezas reutilizables de UI
  hooks/         useAhorroBreakdown, useCurrentMonthId
  lib/           firebase.ts (inicialización y conexión opcional a emuladores)
  pages/         Una pantalla por archivo
    auth/        Login
    onboarding/  Flujo de 4 pasos (fuentes, reparto, subcategorías, métodos de pago)
  services/      Toda la escritura y consultas principales a Firestore
  store/         authStore (Zustand)
  types/         Modelos de datos
  utils/         Funciones puras (cálculo, formato, políticas, exportación, diagnósticos)
docs/            Documentación del proyecto
scripts/         Migraciones puntuales (Node + firebase-admin)
```

**Regla de organización:** las pantallas no escriben directamente en
Firestore; todas delegan en `src/services/` (incluidas `RegisterIncome` y
`RegisterExpense`, que ya usan `registerIncome`, `registerExpense`,
`purchaseGoalExpense`, `withdrawFromFund`, `registerLoanFundedExpense` y
`registerCreditCardPurchase`).

---

## 3. Modelo de datos (Firestore)

```
users/{uid}                                  Perfil
  months/{monthId}                           Mes, id "YYYY-MM"
    transactions/{txId}                      Ingresos, egresos y recibos de préstamo
    movements/{movementId}                   Traslados entre categorías y ajustes de mes cerrado
  goalAllocations/{allocationId}             Asignaciones a metas
  loans/{loanId}                             Préstamos recibidos y sus cuotas
    payments/{paymentId}                     Pagos confirmados por el usuario
    fundMovements/{movementId}               Reasignaciones históricas (solo lectura/limpieza)
  creditCards/{cardId}                       Tarjetas de crédito registradas
    statements/{statementId}                 Estados de cuenta confirmados
    payments/{paymentId}                     Pagos de tarjeta confirmados
migrationBackups/{...}                       Respaldos de migraciones
```

### `users/{uid}` — perfil

```ts
{
  name, email
  sources: { id, name }[]                    Fuentes de ingreso
  distribution: { necesidad, ocio, ahorro }  Porcentajes actuales, suman 100
  subcategories: { necesidad: string[], ocio: string[] }
  paymentMethods: { id, name, type }[]
  onboardingCompleted: boolean
  lastClosedMonth: string | null             Nota histórica: guarda el mes activo actual (YYYY-MM)
  pendingCloseMonthId?: string | null        Mes previo abierto en ventana de gracia (días 1–3)
  unseenClosedMonthId?: string | null        Último mes cerrado pendiente de mostrar resumen
  closingMode?: "auto_grace"
  closingPolicy?: {
    necesidadSurplus: "rollover_all" | "sweep_to_savings" | "rollover_capped"
    necesidadRolloverCapCents?: number
    ocioSurplus: "sweep_to_savings" | "rollover_all"
  }
  timeZone?: string                          Zona IANA (default: "America/Lima")
  savingsTotalCents: number                  Ahorro acumulado global (>= 0)
  savingsGoals: SavingsGoal[]
  fixedIncomes?: { id, name, monthlyAmountCents }[]
  essentialNeeds?: { id, name, monthlyAmountCents }[]
  expenseTemplates?: ExpenseTemplate[]
  subcategoryBudgets?: { category, subcategory, monthlyLimitCents }[]
  dataDeletionMode?: "reset" | "delete-account"
  dataDeletionStartedAt?: Timestamp | null
}
```

`fixedIncomes` y `essentialNeeds` son **declaraciones**, no dinero real. Sirven
para calcular el porcentaje mínimo recomendado de Necesidad y para autocompletar
montos en los formularios. El campo antiguo `closingNotification` fue eliminado
en `4074014`.

`subcategoryBudgets` guarda objetivos mensuales opcionales para subcategorías
de Necesidad y Ocio. Se compara cada objetivo con el consumo de esa
subcategoría, incluido el financiado con préstamo o tarjeta, sin contar de
nuevo pagos de deuda. Los avisos son informativos: no modifican porcentajes,
topes ni saldos y no bloquean el registro.

### `SavingsGoal`

```ts
{
  id, name
  targetCents: number
  createdAt: Timestamp | null
  kind?: "fondo" | "compra"      Sin valor = "compra"
  allocatedCents?: number        Sin valor = 0
  purchaseCount?: number         Sin valor = 0
  lastPurchasedAt?: string       "YYYY-MM-DD"
}
```

Los campos opcionales existen para que las metas creadas antes de cada
funcionalidad sigan funcionando. **Nunca asumir que están presentes**: usar
siempre los helpers de `utils/savings.ts`.

- **`compra`** (predeterminado): adquisiciones. Solo se puede gastar cuando
  `allocatedCents >= targetCents`, y se gasta completa.
- **`fondo`**: colchón de emergencia. Permite retiros parciales y no exige
  haber llegado al objetivo. Nunca se ofrece un botón de "usar" al completarse.

### `months/{monthId}` — mes

```ts
{
  totalIncomeCents: number       Solo el ingreso QUE SE REPARTIÓ
  distribution: Distribution     Copia congelada del perfil al crearse
  capsCents: { necesidad, ocio } Topes disponibles del mes
  spentCents: { necesidad, ocio }
  ahorroContributedCents: number Todo lo que entró a ahorro este mes
  incomeCount: number            Total de ingresos (incluye aportes directos)
  distributedIncomeCount?: number Ingresos repartidos por % (excluye aportes directos)
  closed: boolean
  remainder?: {
    ocioToAhorroCents: number
    ocioToNextMonthCents?: number
    necesidadToNextMonthCents?: number
    necesidadSweptToAhorroCents?: number
    netDeficitCents?: number
    borrowedNecesidadCents?: number
    borrowedOcioCents?: number
    deficitResolution?: "covered_by_savings" | "carried_forward" | "none"
    coveredBySavingsCents?: number
    uncoveredDeficitCents?: number
    closedAt?: Timestamp | null
  }
  inheritedNecesidadCents?: number            Excedente propio de Necesidad heredado
  inheritedOcioCents?: number                 Excedente propio de Ocio heredado (si rollover_all)
  carriedDeficitCents?: number                Déficit neto arrastrado desde el mes anterior
  directSavingsCents?: number                 Aportes directos, sin repartir
  borrowedCapsCents?: { necesidad, ocio }     Parte del tope que es prestada
  loanFundedSpentCents?: { necesidad, ocio }  Gasto ligado a esos fondos
  createdAt
}
```

### `transactions/{txId}`

`transactionDate` es el día declarado (`YYYY-MM-DD`): hoy por defecto o un día
pasado del mes actual. `localDate` y `serverDate` registran el momento real de
creación. Ya no se solicita ni se escribe `transactionTime` en operaciones
nuevas; solo puede persistir en datos antiguos. El Historial permite corregir
el día declarado en operaciones admitidas del mes actual abierto.

```ts
// Ingreso
{
  type: "income", amountCents, transactionDate, localDate, serverDate,
  description?,
  source: string,               Nombre, o "Aporte directo"
  sourceId?: string,            Id de la fuente; ausente en aportes directos
  distribution: Distribution,   Cuánto fue a cada categoría, en centavos
  isDirectSavings?: boolean
}

// Egreso
{
  type: "expense", amountCents, transactionDate, localDate, serverDate,
  description?,
  category: "necesidad" | "ocio" | "ahorro",
  subcategory: string,          En ahorro, el nombre de la meta
  paymentMethod: string,
  goalId?: string,              Solo en compras de meta o retiros de fondo
  fundedByLoanId?: string,      Si se pagó explícitamente con un préstamo
  fundedByLoanName?: string,
  loanPaymentId?: string,       Si es una devolución de préstamo
  loanId?: string,
  creditCardId?: string,        Si se compró con tarjeta o corresponde a un cargo
  creditCardName?: string,
  creditCardStatementId?: string,
  creditCardChargeKind?: "interest-fees",
  tags?: string[]
}

// Préstamo recibido (no es ingreso)
{
  type: "loan", loanId, lender?, destinationCategory,
  amountCents, transactionDate, localDate, serverDate
}
```

Ojo: en un ingreso, `distribution` guarda **montos en centavos**, no
porcentajes. En el perfil y en el mes, `distribution` guarda **porcentajes**.

### `movements/{movementId}` — inmutable

```ts
{
  userId, monthId, origin, destination, amountCents, reason?,
  kind?: "transfer" | "closed_month_adjustment",
  referenceMonthId?: string,
  category?: "necesidad" | "ocio" | "ahorro",
  deltaCents?: number,
  transactionDate, serverDate
}
```

Registra traslados de excedente entre categorías y asientos de ajuste de mes
cerrado (`closed_month_adjustment`, escritos en el mes abierto actual sin
modificar el documento del mes cerrado).

### `goalAllocations/{allocationId}` — inmutable

```ts
{ userId, goalId, goalName, direction: "assign" | "release",
  amountCents, transactionDate, serverDate }
```

No registra compras ni retiros (esos ya dejan rastro como egreso).

### `loans/{loanId}` y `payments/{paymentId}`

Guarda por separado `amountReceivedCents` y `totalToRepayCents`, además de
`borrowedAvailableCents`, `borrowedAvailableByCategory`, `paidCents` y un
calendario de cuotas (`installments`). Un préstamo anterior
(`importedExisting: true`) conserva su fecha real y calendario pero **no infla
`capsCents` ni `borrowedCapsCents`** ni cuenta como ingreso. Los documentos
`fundMovements` solo se conservan para registros históricos previos (las reglas
no admiten crear nuevos).

### `creditCards/{cardId}`, `statements/{statementId}` y `payments/{paymentId}`

Registra tarjetas de crédito (límite, deuda actual, días de corte y
vencimiento, estado activo y último corte). Admite opcionalmente
`annualRateBps` (TEA entera en puntos básicos `0..50000`, `100 bps = 1.00%`) y
`revolvingPlan` (resumen informativo del plan de cuotas en sistema francés:
`principalCents`, `annualRateBps`, `installmentCount`, `firstDueDate`,
`estimatedMonthlyPaymentCents`, `totalInterestCents`, `totalPaymentCents`,
`createdAt`). Ambos campos se validan estrictamente en `firestore.rules` y no
modifican sobres, deuda ni pagos.

---

## 4. Invariantes — lo que no se debe romper

### 4.1 Centavos enteros sin `-0` ni decimales
Nunca decimales ni `-0` (en el SDK Web de Firestore, `-0` se serializa como
`doubleValue`). Usar `toIntCents` (`src/utils/currency.ts`). En las reglas de
Firestore, `isIntValue` acepta enteros guardados históricamente como `float`
sin parte decimal. `calculateDistribution` trunca Necesidad y Ocio hacia abajo
y deja el residuo en Ahorro.

### 4.2 Una sola fuente de verdad; ahorro sin saldos espejo
```
sin asignar = savingsTotalCents − Σ(goal.allocatedCents)
```
**"Sin asignar" nunca se guarda.** Asignar y liberar no tocan
`savingsTotalCents`.

### 4.3 El progreso de una meta se mide contra lo asignado a ella
Comprar valida `goal.allocatedCents >= goal.targetCents` y además
`savingsTotalCents >= goal.targetCents` (y en retiros de fondo,
`savingsTotalCents >= amountCents`).

### 4.4 Gate `distributedIncomeCount` y reparto del mes
`month.distribution` se congela una vez que el mes tiene ingresos repartidos
(`distributedIncomeCount > 0`, o fallback `totalIncomeCents > 0` en meses
legacy). Los aportes directos incrementan `incomeCount`, pero **no**
`distributedIncomeCount`, de modo que no congelan el reparto. En Ajustes el
usuario elige aplicar cambios de porcentaje en modo `"next_income"` (si el mes
aún no tiene ingresos repartidos) o `"next_month"`.

### 4.5 Los aportes directos no entran en la base de los porcentajes
Suman a `directSavingsCents`, no a `totalIncomeCents` ni a
`distributedIncomeCount`. `getMonthInitialSplit` los excluye y
`useAhorroBreakdown` los descuenta de `untrackedCents`. Su monto no se edita.

### 4.6 Ahorro nunca negativo ni sobreasignado; honestidad ante datos no determinables
Revertir o reducir un ingreso bloquea la operación si dejaría disponibles
propios negativos, `savingsTotalCents < 0` o ahorro sobreasignado respecto a
metas. Si un dato no se puede determinar, se muestra como tal (`null` / `"No
determinable"`) en lugar de sustituirlo por cero.

### 4.7 Los historiales son inmutables y los meses cerrados no se modifican
`movements` y `goalAllocations` no se editan ni borran en uso normal. Los meses
cerrados no se reabren ni modifican por operaciones normales (las únicas
excepciones son `dataDeletionMode` y los asientos de ajuste
`closed_month_adjustment`, que se escriben en el mes abierto actual).

### 4.8 Nunca mover dinero ni ocultar déficits en silencio
Ningún déficit desaparece en silencio: en el cierre (`getMonthRemainders`),
los déficits y excedentes propios entre Necesidad y Ocio se netean antes de
aplicar `closingPolicy`. Si queda faltante neto, se persiste en
`remainder.netDeficitCents`: en ventana de gracia el usuario elige
`covered_by_savings` o `carried_forward`; en cierre automático tras vencer la
gracia queda registrado con `deficitResolution: "none"`.

### 4.9 Préstamos separados y topes cash-basis (ingresos reales)
Un préstamo **no es ingreso** (no suma a `totalIncomeCents`,
`distributedIncomeCount`, porcentajes ni `savingsTotalCents`), y su remanente
nunca absorbe déficits propios ni pasa a Ahorro. `capsCents` solo refleja
dinero efectivamente recibido (ingresos repartidos, traslados y excedentes
heredados propios; los préstamos se separan en `borrowedCapsCents`). En
`spentCents`, las compras e intereses de tarjeta se contabilizan en el mes en
que ocurren; pagar la tarjeta solo reduce deuda sin volver a contar el gasto.

### 4.10 Eliminación completa y reanudable
`dataDeletionMode` (`"reset"` | `"delete-account"`) bloquea nuevas
operaciones financieras y habilita la limpieza por lotes (≤ 400 operaciones),
reanudable ante fallos de conexión.

---

## 5. Servicios (`src/services/`)

- **`monthService.ts`**: `hasDistributedIncomes`, `checkAndCloseMonth`,
  `ensureCurrentMonth` (incluye ventana de gracia de 3 días),
  `confirmMonthClose` (resolución explícita de déficit con `closingPolicy`),
  `acknowledgeClosedMonthSummary`, `updateDistributionNow` (modos
  `"next_income"` / `"next_month"`), `moveSurplus`.
- **`transactionService.ts`**: `registerIncome`, `registerExpense`,
  `updateIncome`, `updateExpense`, `deleteTransaction`, `purchaseGoalExpense`,
  `withdrawFromFund`, `recordClosedMonthAdjustment`.
- **`loanService.ts`**: `watchLoans`, `watchLoanMonths`, `createLoan` (soporta
  `importedExisting`), `cancelUnusedLoan`, `registerLoanFundedExpense`,
  `recordLoanPayment`.
- **`creditCardService.ts`**: compras con tarjeta, confirmación/cancelación de
  estados de cuenta (intereses/cargos como gasto de Necesidad), pagos de tarjeta
  (solo reducen deuda), `updateCreditCardAnnualRate`,
  `saveCreditCardRevolvingPlan` y `clearCreditCardRevolvingPlan`.
- **`savingsGoalService.ts`**: `assignToGoal`, `unassignFromGoal`,
  `saveGoalDefinitions`, `getGoalAllocations`.
- **`movementService.ts`**: `getMonthMovements`, `getMonthInitialSplit`.
- **`analyticsService.ts`**: `formatCategoryBreakdown`, `getMonthExpenses`,
  `computeTopSubcategories`, `computeTopPaymentMethods`, `watchTrailingMonths`.
- **`exportService.ts`**: `getAvailableMonths`, `getImportedLoanIds`,
  `getHistoryTransactions`, `getHistoryExportBundle`, `getHistoryExportRows`,
  `buildHistoryCsv` (tabla plana separada por `;` con BOM y préstamos separados
  del ingreso), `downloadCsv`.
- **`historyXlsxService.ts`**: libro Excel (`.xlsx`) cargado bajo demanda con
  4 hojas: `Resumen` (con tabla mensual sin autofiltro), `Movimientos`,
  `Presupuesto vs Real` y `Matriz Anual` (`src/utils/historyExport.ts`).
- **`userService.ts`**: `buildInitialUserProfile`, `createUserProfile`,
  `updateUserProfile`, catálogos de subcategorías/métodos de pago/fuentes
  (incluidos renombres), `updateClosingPolicy`, `updateUserTimeZone`.
- **Otros servicios:** `accountDataService.ts` (reset/eliminación),
  `closingDetailService.ts` (lectura puntual sin caché de mes, transacciones y
  movimientos para el cuadre de cierre), `expenseSuggestionService.ts`,
  `expenseTemplateService.ts`, `monthClosingNoticeService.ts`,
  `subcategoryBudgetService.ts`, `transactionTimingService.ts`.
- **Utilidades de ahorro, cierre y tarjetas clave:** `src/utils/savingsMetrics.ts`
  (`computeMonthSavingsMetrics`, única fuente de verdad compartida por
  `useAhorroBreakdown` y `monthlySavings.ts`; desde `5702b79` descuenta
  `month.remainder.coveredBySavingsCents` en las salidas del mes cerrado),
  `src/utils/closingReconciliation.ts` (`computeClosingReconciliation`, motor
  puro de cuadre contable del cierre de mes con cálculo independiente de ambos
  lados, brechas por sobre, ahorro sin rastrear y bloque separado de préstamos) y
  `src/utils/creditCardRevolving.ts` (`teaBpsToMonthlyRate` según fórmula
  efectiva SBS Perú, `estimateNextCycleInterest` y
  `buildRevolvingInstallmentPlan` en sistema francés con centavos enteros) y
  `src/utils/upcomingDueDates.ts` (`buildUpcomingDueDates`, motor puro UTC de
  próximos vencimientos de préstamos y tarjetas sin doble conteo) junto al
  componente compacto `src/components/UpcomingDueCard.tsx`.

*(El código muerto anterior — `getOrCreateMonth`, `registerIncomeSplit`,
`getUserProfile` — ya fue eliminado.)*

---

## 6. Pantallas (`src/pages/`)

| Ruta | Pantalla | Qué muestra / carga |
|---|---|---|
| `/dashboard` | Dashboard | Estado del mes, «Fondos para pagar» (siempre visible con estado vacío), ahorro neto mensual, mover excedente y banner de ventana de gracia |
| `/income/new` | RegisterIncome | Registrar ingreso o aporte directo a Ahorro (vía `transactionService`) |
| `/expense/new` | RegisterExpense | Gasto propio, con préstamo, con tarjeta, compra de meta o retiro de fondo (vía `services/`) |
| `/expense-templates` | ExpenseTemplates | Atajos de formulario para gastos frecuentes |
| `/subcategory-budgets` | SubcategoryBudgets | Objetivos mensuales informativos por subcategoría |
| `/history` | History | Historial, corrección de fecha en mes abierto, edición/borrado, asientos de ajuste y exportación CSV/XLSX |
| `/history/edit/:monthId/:txId` | EditTransaction | Editar transacción |
| `/charts` | ChartsScreen *(lazy)* | Análisis: distribución, top gastos, períodos personalizados, etiquetas |
| `/movements` | Movements | Desglose del ahorro neto del mes y movimientos |
| `/goals` | SavingsGoals | Metas y fondos: asignar, liberar, historial de asignaciones |
| `/loans` | Loans *(lazy)* | Préstamos, cuotas, importación de préstamos anteriores y pagos |
| `/credit-cards` | CreditCards *(lazy)* | Tarjetas revolventes, TEA opcional, interés estimado del siguiente ciclo, plan de cuotas guardado/simulador, estados de cuenta, pagos y aviso «Exceso» |
| `/upcoming` | UpcomingDueDates *(lazy)* | Próximos vencimientos consolidados de préstamos y tarjetas con totales separados, filtros y agrupación por urgencia |
| `/close-month/:monthId?` | CloseMonth | Cuadre contable del cierre o proyección (`mode="detailed"`) con 2 tarjetas visibles y detalle plegado de Ahorro, traslados y préstamos |
| `/settings` | Settings | Perfil, reparto, políticas de cierre, zona horaria, catálogos, metas, tema, peligro y **versión del build** (`formatAppBuildLabel`) |
| `/admin` | AdminOnboarding | Reeditar el perfil (restringido por `VITE_ADMIN_UID`) |

---

## 7. Reglas de Firestore (`firestore.rules`)

- Todo exige `request.auth.uid == userId`.
- `isIntValue(value)` acepta `int` o `float` sin parte decimal (compatibilidad
  con enteros guardados históricamente como double).
- **`users/{uid}`**: valida transiciones de `lastClosedMonth` (mes activo) con
  `getAfter()`, `savingsTotalCents` entero `>= 0` y conserva campos legacy.
- **`months`**: creación y actualización validadas estrictamente;
  `distribution` solo cambia si `distributedIncomeCount == 0` (con fallback
  legacy `totalIncomeCents > 0`); `validClosureRemainder` admite el formato
  nuevo completo (`ocioToAhorroCents`, `ocioToNextMonthCents`,
  `necesidadToNextMonthCents`, `necesidadSweptToAhorroCents`,
  `netDeficitCents`, `borrowed*`, `deficitResolution`, `coveredBySavingsCents`,
  `uncoveredDeficitCents`, `closedAt`) y el legacy `{ ocioToAhorroCents }`.
- **`transactions`**: mes abierto (`get`/`getAfter`), tolerancia de 3 días
  respecto a `request.time`, reparto exacto y contrapartidas de préstamos y
  tarjetas.
- **`loans` y `payments`**: contrapartidas de recepción, cancelación y pagos;
  no admite nuevos `fundMovements`.
- **`creditCards`, `statements` y `payments`**: validación de estados,
  intereses en Necesidad, correspondencia con `activeStatement` y validación
  estricta de `annualRateBps` (`0..50000`) y `revolvingPlan` (mapa de 8 claves,
  fecha calendario real, `totalPaymentCents == principalCents + totalInterestCents`,
  `createdAt == request.time`, prohibido en `create` y compatible con documentos
  legacy cuando no cambian).
- **`movements` y `goalAllocations`**: solo creación validada (incluye
  `closed_month_adjustment`); inmutables fuera de `dataDeletionMode`.
- **Estado de despliegue en producción:** `firestore.rules` desplegadas el
  **2026-12-30** desde `Carlos-Dev` en el commit `1a6f4fd`; Hosting
  (`https://kowalski-pwa.web.app`) desplegado el **2026-12-30** desde
  `Carlos-Dev` en el commit `6c6c4d8`.

*(Ver los riesgos financieros aceptados en `AGENTS.md`.)*

---

## 8. Pruebas

- **Unitarias (sin emulador):** `npm test` — **375 pruebas** en **45 archivos**
  (`src/utils/*.test.ts`, `src/components/*.test.ts`, `src/hooks/*.test.ts`,
  `src/pages/*.test.ts`, `src/services/*.test.ts`).
- **Integración y reglas contra emuladores (omitidas sin flags):** **432
  pruebas** en 5 suites:
  - Puerto `8180` (Firestore, config temporal fuera del repo; `firebase.json`
    define `8080`):
    - `RUN_MONTH_RULES_TESTS=true`: `monthTransactionRules.integration.test.ts`
      (159), `loanCardLocalRules.integration.test.ts` (114),
      `loanCardLinkedRules.integration.test.ts` (83).
    - `RUN_MONTH_RULES_TESTS=true` o `RUN_USER_RULES_TESTS=true`:
      `userLastClosedMonthRules.integration.test.ts` (73).
  - Puertos `8080`/`9099` (Firestore + Auth):
    - `RUN_FIREBASE_EMULATOR_TESTS=true`:
      `accountDataService.integration.test.ts` (3).
- Con `firebase-tools@16.0.1`, los emuladores requieren **JDK 25+**.

---

## 9. Despliegue

```bash
npm test && npm run lint && npm run build
# Si firestore.rules cambió, SIEMPRE primero:
firebase deploy --only firestore:rules --project kowalski-pwa
# Luego hosting:
firebase deploy --only hosting --project kowalski-pwa
```

- El agente puede ejecutar `git push` (solo a `Carlos-Dev`) y `firebase deploy` cuando el trabajo esté listo y verificado, **siempre previa confirmación explícita del usuario** (el usuario también puede hacer push con GitHub Desktop y deploy manual).
- `vite.config.ts` inyecta `__APP_BUILD_ID__` con la fecha/hora UTC del build
  (`YYYY-MM-DD HH:mm UTC`), **sin** hash de commit; se muestra en Ajustes.
- PWA con `registerType: "prompt"` y `skipWaiting: false` (`UpdatePrompt`).
- Variables en `.env` (ignorado por Git junto con `.env.*` excepto
  `!.env.example`, `*.pem` y `*.key`): configuración web de Firebase y
  `VITE_ADMIN_UID`.

---

## 10. Migraciones (`scripts/`)

`migrate-caps-ahorro.mjs` — Corrige cuentas antiguas que guardaron ahorro en el
campo muerto `capsCents.ahorro`. Patrón para futuras migraciones: simulación
por defecto (`--apply` para escribir), `--uid` explícito, respaldo en
`migrationBackups/`, idempotente, `--cleanup` separado, credenciales vía
`GOOGLE_APPLICATION_CREDENTIALS` fuera del repo.

---

## 11. Limitaciones conocidas y pendientes

### Defectos y mejoras pendientes
- **Monitoreo de errores (Sentry)** y verificación manual tras iniciar sesión
  en producción.
- **Tamaño de chunks:** `index`, `transactionTiming` y `historyXlsxService`
  superan 500 kB sin comprimir (aunque `ChartsScreen`, `Loans`, `CreditCards` y
  `historyXlsxService` ya están separados en chunks).

### Límites de la plataforma
- El plan **Spark** limita lecturas y escrituras diarias; con varios usuarios
  activos conviene evaluar **Blaze** y alertas de presupuesto.

---

## 12. Cómo trabajar en este proyecto

1. **Trabajar solo en `Carlos-Dev`**; no tocar `master`. Un solo chat escribe a
   la vez (**Desarrollo**); **QA** es solo lectura.
2. **Antes de tocar dinero, leer la sección 4.**
3. **Buscar las interacciones** entre mes, ahorro, metas, préstamos, tarjetas y
   exportación antes de modificar un campo.
4. **Verificar con `npm test`, `npm run lint` y `npm run build`** tras cada
   cambio (y correr suites de emulador si se toca `firestore.rules`, cierres o
   operaciones vinculadas).
5. **No ejecutar `npm audit fix --force`**. Preferir parches puntuales y
   commits pequeños cuando el usuario lo solicite.
6. **Preferir mostrar la verdad antes que un número bonito:** si un dato no se
   puede determinar, indicarlo explícitamente.
