/** Mês no formato "AAAA-MM". */
export type MonthKey = string;

/**
 * Grupos de linhas do fluxo pessoal, espelhando os blocos da planilha:
 * - pessoal: despesas do mês (Cartões, Condomínio, Carro...) — somadas ao Saldo Inicial para formar o "Saldo 1"
 * - renda:   entradas pessoais que chegam no fim do mês (13º, férias, aluguéis). As retiradas da empresa entram
 *            automaticamente, vindas do fluxo da empresa.
 * - extra:   outros lançamentos após o resgate (ex.: "AP novo")
 */
export type LineGroup = "pessoal" | "renda" | "extra";

/**
 * Grupos do fluxo da empresa:
 * - faturamento: receitas da PJ
 * - despesa:     impostos, INSS, contabilidade… (podem ser % do faturamento)
 * - retirada:    pró-labore e lucro distribuído — viram receita no fluxo pessoal
 */
export type CompanyGroup = "faturamento" | "despesa" | "retirada";

export interface FlowLine<G extends string = LineGroup> {
  id: string;
  name: string;
  category: string;
  group: G;
  /** Valor por mês. Pessoal e despesas da empresa: negativo = saída. Retiradas: valor retirado (positivo). */
  values: Record<MonthKey, number>;
  /** Coluna "Base" da planilha: orçamento mensal da linha, com o mesmo sinal dos valores. */
  base?: number;
  /** Despesa da empresa calculada como fração do faturamento do mês (0.06 = 6%). */
  pctFaturamento?: number;
  /** Retirada que distribui automaticamente o resultado do mês (faturamento − despesas − demais retiradas). */
  auto?: boolean;
}

export type CompanyLine = FlowLine<CompanyGroup>;

export interface CompanyState {
  name: string;
  /** Fluxo da empresa ligado (quem é PJ). Desligado, as receitas vêm só do fluxo pessoal (ex.: salário CLT). */
  enabled?: boolean;
  /** Saldo em caixa da PJ no início do primeiro mês. */
  openingBalance: number;
  lines: CompanyLine[];
  /** Dia do mês em que o faturamento entra no caixa da PJ (padrão 28). */
  receiveDay?: number;
  /** Dia do mês em que pró-labore e lucro são transferidos para a conta pessoal (padrão 28). */
  withdrawDay?: number;
}

export interface Investment {
  id: string;
  name: string;
  /** Saldo no início do primeiro mês do fluxo. */
  balance: number;
  /** Rendimento mensal (0.005 = 0,5% a.m.). */
  monthlyRate: number;
  /** Conta que recebe as aplicações/resgates do "Saldo 1". */
  sweepTarget: boolean;
  /** Previdência fica fora do total "TT INVESTIMENTO", como na planilha. */
  kind: "investimento" | "previdencia";
}

export interface CashflowSettings {
  startMonth: MonthKey;
  months: number;
  openingBalance: number;
  /** "Resgate": zera a conta corrente todo mês aplicando/resgatando o Saldo 1 nos investimentos. */
  sweep: boolean;
  /** Quanto manter na conta corrente antes de sugerir aplicar a sobra (tela Hoje). */
  keepInAccount?: number;
}

export interface Transaction {
  id: string;
  date: string; // AAAA-MM-DD
  description: string;
  amount: number; // negativo = despesa
  category: string;
  account: string;
  source: "manual" | "openfinance";
  externalId?: string;
}

export interface Goal {
  id: string;
  name: string;
  target: number;
  saved: number;
  deadline: string; // AAAA-MM
  icon?: string;
  /**
   * "patrimonio": o valor guardado vem do fluxo (investimentos + previdência, com rendimentos); "desafio": vem dos depósitos
   * marcados no Desafio; senão, é lançado à mão.
   */
  kind?: "manual" | "patrimonio" | "desafio";
  /** Meta de patrimônio: soma a previdência (padrão: sim). O saldo em conta corrente não entra. */
  includePrevidencia?: boolean;
}

export interface Bill {
  id: string;
  name: string;
  amount: number;
  dueDay: number;
  category: string;
  /** Meses (AAAA-MM) já pagos. */
  paid: MonthKey[];
  /** De onde vem: cadastrada à mão, ou gerada de uma despesa do fluxo pessoal / da empresa. */
  source?: "manual" | "pessoal" | "empresa";
  lineId?: string;
  /** Valor calculado (ex.: % do faturamento) — não editável na conta. */
  computed?: boolean;
  /** Pagamentos registrados por mês. */
  payments?: Record<MonthKey, Payment>;
}

/** Pagamento de uma conta num mês. */
export interface Payment {
  /** Valor efetivamente pago. */
  amount: number;
  /** Data do pagamento (AAAA-MM-DD). */
  date: string;
  /** Valor que estava previsto no fluxo antes do pagamento (para desfazer, se o pago foi diferente). */
  planned: number;
  /** Lançamento criado em Lançamentos para este pagamento. */
  transactionId?: string;
  /** Movimento criado na conta (pessoal ou PJ) para este pagamento/recebimento. */
  movementId?: string;
}

/** Contas: a corrente pessoal e o caixa da empresa. */
export type Account = "pessoal" | "pj";

/**
 * Movimento real numa conta. "saldo" é um ponto de partida ("tenho R$ X agora"): o saldo atual é o último
 * "saldo" mais os movimentos registrados depois dele.
 */
export interface Movement {
  id: string;
  /** Momento do registro (ISO). */
  at: string;
  /** Data do movimento (AAAA-MM-DD). */
  date: string;
  account: Account;
  kind: "saldo" | "pagamento" | "recebimento" | "transferencia" | "gasto" | "ajuste" | "aplicacao" | "resgate";
  /** Valor com sinal (entrada +, saída −). Para "saldo", o saldo informado. */
  amount: number;
  description: string;
  /** Ligação com o que gerou o movimento: "bill:<id>:<mês>", "rec:<linha>:<mês>", "transfer:<id>". */
  ref?: string;
  /** Linha do fluxo que o gasto consome (orçamento). */
  lineId?: string;
  category?: string;
  /** Lançamento criado em Lançamentos junto com o movimento. */
  transactionId?: string;
}

/** Recebimentos registrados de uma receita do fluxo (renda pessoal ou faturamento da empresa), por mês. */
export interface LineReceipt {
  received: MonthKey[];
  payments?: Record<MonthKey, Payment>;
  /** Dia previsto para receber. */
  day?: number;
}

/** Ajustes da conta a pagar gerada automaticamente de uma despesa do fluxo (por id da linha). */
export interface LineBill {
  dueDay: number;
  paid: MonthKey[];
  /** Nome próprio na lista de contas (senão, o nome da linha). */
  name?: string;
  /** Não é uma conta a pagar (ex.: "Lazer"): some da lista. */
  hidden?: boolean;
  /** Pagamentos registrados por mês (os meses pagos também ficam em `paid`). */
  payments?: Record<MonthKey, Payment>;
}

export interface BankConnection {
  id: string;
  institution: string;
  itemId: string;
  mode: "pluggy" | "sandbox";
  lastSync?: string;
}

export type ChallengeFrequency = "diaria" | "semanal" | "quinzenal" | "mensal";

export interface ChallengePlan {
  /** Nome escolhido (senão, "Desafio dos R$ ..."). */
  name?: string;
  /** Meta em reais. */
  target: number;
  /** Soma dos valores da tabela atual: o que faltava guardar quando ela foi montada. */
  tableTotal: number;
  /** Quantidade de valores na tabela (par). */
  cells: number;
  start: string; // AAAA-MM-DD
  deadline: string; // AAAA-MM-DD
  frequency: ChallengeFrequency;
  /** Guardado em tabelas anteriores, por mês. */
  previous?: Record<MonthKey, number>;
  /** Quantos depósitos foram feitos em tabelas anteriores. */
  previousCount?: number;
}

export interface AppState {
  version: 1;
  settings: CashflowSettings;
  lines: FlowLine[];
  company: CompanyState;
  investments: Investment[];
  transactions: Transaction[];
  goals: Goal[];
  /** Contas cadastradas à mão. */
  bills: Bill[];
  /** Ajustes das contas geradas das despesas do fluxo. */
  lineBills?: Record<string, LineBill>;
  connections: BankConnection[];
  /** false = ainda não respondeu "Como você recebe?" (CLT ou PJ). Estados antigos não têm o campo e não perguntam. */
  onboarded?: boolean;
  /** Meses já fechados (previsto x realizado), do mais antigo ao mais recente. */
  closedMonths?: ClosedMonth[];
  /** Movimentos reais das contas (saldo informado, pagamentos, recebimentos, transferências...). */
  movements?: Movement[];
  /** Recebimentos das receitas do fluxo, por id da linha. */
  receipts?: Record<string, LineReceipt>;
  /** Desafio de depósitos: posição na tabela → data do depósito (AAAA-MM-DD). */
  challenge?: Record<string, string>;
  /** Configuração do desafio. Sem ela, vale o plano original dos R$ 90 mil. */
  challengePlan?: ChallengePlan;
}

/** Fechamento de um mês: saldos reais informados e o que estava previsto. */
export interface ClosedMonth {
  month: MonthKey;
  closedAt: string;
  previsto: { saldoConta: number; investimentos: Record<string, number>; caixaPJ?: number };
  realizado: { saldoConta: number; investimentos: Record<string, number>; caixaPJ?: number };
  /** Nomes dos investimentos no fechamento (para o histórico, mesmo que sejam renomeados depois). */
  nomes: Record<string, string>;
  /** Como estava antes de fechar, para reabrir. */
  antes: {
    openingBalance: number;
    investimentos: Record<string, number>;
    caixaPJ: number;
    /** Valores preenchidos com a Base no novo último mês (linha → mês), apagados ao reabrir. */
    preenchidos: { lineId: string; month: MonthKey; company?: boolean }[];
  };
}
