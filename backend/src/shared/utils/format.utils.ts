import { ProductCurrency } from '@prisma/client';

/**
 * Utilitários de formatação para dados do contrato
 *
 * Responsabilidades:
 * - Formatar CPF, CNPJ, CEP, RG para exibição no contrato
 * - Formatar valores monetários em BRL
 * - Converter números para extenso em português
 *
 * IMPORTANTE: Os valores são formatados ANTES de enviar ao DocuSign
 * para que apareçam corretamente no contrato gerado.
 */

/**
 * Formata CPF para exibição: ###.###.###-##
 * @param value - CPF com apenas números (11 dígitos)
 * @returns CPF formatado
 * @example formatCpf('12345678901') => '123.456.789-01'
 */
export function formatCpf(value?: string | null): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 11) return value;
  return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

/**
 * Formata CNPJ para exibição: ##.###.###/####-##
 * @param value - CNPJ com apenas números (14 dígitos)
 * @returns CNPJ formatado
 * @example formatCnpj('12345678000199') => '12.345.678/0001-99'
 */
export function formatCnpj(value: string): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 14) return value;
  return digits.replace(
    /(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,
    '$1.$2.$3/$4-$5',
  );
}

/**
 * Formata documento (CPF ou CNPJ) para exibição, detectando pelo nº de dígitos
 * @param value - CPF (11 dígitos) ou CNPJ (14 dígitos), com ou sem formatação
 * @returns Documento formatado
 * @example formatDocument('12345678901') => '123.456.789-01'
 * @example formatDocument('12345678000199') => '12.345.678/0001-99'
 */
export function formatDocument(value: string): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 14) return formatCnpj(digits);
  return formatCpf(digits);
}

/**
 * Formata CEP para exibição: #####-###
 * @param value - CEP com apenas números (8 dígitos)
 * @returns CEP formatado
 * @example formatCep('01234567') => '01234-567'
 */
export function formatCep(value?: string | null): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 8) return value;
  return digits.replace(/(\d{5})(\d{3})/, '$1-$2');
}

/**
 * Formata RG para exibição: ##.###.###-#
 * @param value - RG com apenas números (9 dígitos)
 * @returns RG formatado
 * @example formatRg('123456789') => '12.345.678-9'
 */
export function formatRg(value?: string | null): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  // Unificação RG/CPF: 10-11 dígitos é um CPF sendo usado como documento de RG.
  if (digits.length >= 10 && digits.length <= 11) {
    return formatCpf(digits);
  }
  if (digits.length < 7 || digits.length > 9) return value;
  // RG pode ter 7, 8 ou 9 dígitos dependendo do estado
  if (digits.length === 9) {
    return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{1})/, '$1.$2.$3-$4');
  }
  if (digits.length === 8) {
    return digits.replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2.$3');
  }
  return digits.replace(/(\d{1})(\d{3})(\d{3})/, '$1.$2.$3');
}

/**
 * Formata valor monetário de acordo com sua moeda em pt-BR.
 * @param value - Valor numérico
 * @param currency - Moeda do valor
 * @returns Valor formatado na moeda informada
 */
export function formatCurrency(
  value: number | null | undefined,
  currency?: ProductCurrency | null,
): string {
  if (value === null || value === undefined || isNaN(value)) return '';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: currency ?? ProductCurrency.BRL,
  }).format(value);
}

/**
 * Formata valor monetário em BRL: R$ #.###.###,##
 * @param value - Valor numérico
 * @returns Valor formatado em reais
 * @example formatBRL(1234567.89) => 'R$ 1.234.567,89'
 */
export function formatBRL(value?: number | null): string {
  return formatCurrency(value, ProductCurrency.BRL);
}

/**
 * Converte número para extenso em português brasileiro
 * @param value - Valor numérico (até bilhões)
 * @returns Valor por extenso
 * @param currency - Moeda do valor (padrão BRL): "reais" ou "dólares"
 * @example numberToWords(1234567.89) => 'um milhão, duzentos e trinta e quatro mil, quinhentos e sessenta e sete reais e oitenta e nove centavos'
 * @example numberToWords(2000000, ProductCurrency.USD) => 'dois milhões de dólares'
 */
export function numberToWords(
  value?: number | null,
  currency?: ProductCurrency | null,
): string {
  if (value === null || value === undefined || isNaN(value)) return '';
  const [singular, plural] =
    currency === ProductCurrency.USD ? ['dólar', 'dólares'] : ['real', 'reais'];

  // Arredonda em centavos antes de separar: 1.999 vira 2 reais, não
  // "um real e cem centavos"; 0.004 vira "zero reais", não string vazia.
  const totalCentavos = Math.round(Math.abs(value) * 100);
  if (totalCentavos === 0) return `zero ${plural}`;
  const inteiro = Math.floor(totalCentavos / 100);
  const centavos = totalCentavos % 100;

  const unidades = [
    '',
    'um',
    'dois',
    'três',
    'quatro',
    'cinco',
    'seis',
    'sete',
    'oito',
    'nove',
    'dez',
    'onze',
    'doze',
    'treze',
    'quatorze',
    'quinze',
    'dezesseis',
    'dezessete',
    'dezoito',
    'dezenove',
  ];

  const dezenas = [
    '',
    '',
    'vinte',
    'trinta',
    'quarenta',
    'cinquenta',
    'sessenta',
    'setenta',
    'oitenta',
    'noventa',
  ];

  const centenas = [
    '',
    'cento',
    'duzentos',
    'trezentos',
    'quatrocentos',
    'quinhentos',
    'seiscentos',
    'setecentos',
    'oitocentos',
    'novecentos',
  ];

  function convertGroup(n: number): string {
    if (n === 0) return '';
    if (n === 100) return 'cem';

    let result = '';

    const c = Math.floor(n / 100);
    const d = Math.floor((n % 100) / 10);
    const u = n % 10;

    if (c > 0) {
      result += centenas[c];
      if (d > 0 || u > 0) result += ' e ';
    }

    if (d === 1) {
      result += unidades[10 + u];
    } else {
      if (d > 0) {
        result += dezenas[d];
        if (u > 0) result += ' e ';
      }
      if (u > 0) {
        result += unidades[u];
      }
    }

    return result;
  }

  let resultado = '';

  // Bilhões
  const bilhoes = Math.floor(inteiro / 1000000000);
  if (bilhoes > 0) {
    resultado += convertGroup(bilhoes);
    resultado += bilhoes === 1 ? ' bilhão' : ' bilhões';
  }

  // Milhões
  const milhoes = Math.floor((inteiro % 1000000000) / 1000000);
  if (milhoes > 0) {
    if (resultado) resultado += ', ';
    resultado += convertGroup(milhoes);
    resultado += milhoes === 1 ? ' milhão' : ' milhões';
  }

  // Milhares
  const milhares = Math.floor((inteiro % 1000000) / 1000);
  if (milhares > 0) {
    if (resultado) resultado += ', ';
    resultado += convertGroup(milhares);
    resultado += ' mil';
  }

  // Unidades
  const unidadesRestantes = inteiro % 1000;
  if (unidadesRestantes > 0) {
    if (resultado) resultado += ' e ';
    resultado += convertGroup(unidadesRestantes);
  }

  // Moeda. Valor redondo em milhão/bilhão leva "de": "um milhão de reais".
  if (inteiro > 0) {
    if (inteiro % 1000000 === 0) resultado += ' de';
    resultado += inteiro === 1 ? ` ${singular}` : ` ${plural}`;
  }

  // Centavos
  if (centavos > 0) {
    if (resultado) resultado += ' e ';
    resultado += convertGroup(centavos);
    resultado += centavos === 1 ? ' centavo' : ' centavos';
  }

  return resultado.trim();
}

/**
 * Remove formatação de string, mantendo apenas dígitos
 * @param value - String com formatação
 * @returns String apenas com números
 * @example stripFormatting('123.456.789-01') => '12345678901'
 */
export function stripFormatting(value: string): string {
  if (!value) return '';
  return value.replace(/\D/g, '');
}
