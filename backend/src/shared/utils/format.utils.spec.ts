import { ProductCurrency } from '@prisma/client';
import {
  formatBRL,
  formatCurrency,
  formatRg,
  numberToWords,
} from './format.utils';

describe('formatRg', () => {
  it('formata RG de 7, 8 ou 9 dígitos', () => {
    expect(formatRg('1234567')).toBe('1.234.567');
    expect(formatRg('12345678')).toBe('12.345.678');
    expect(formatRg('123456789')).toBe('12.345.678-9');
  });

  it('formata como CPF quando tiver 11 dígitos (unificação RG/CPF)', () => {
    expect(formatRg('12345678900')).toBe('123.456.789-00');
  });

  it('devolve o valor original para tamanhos inválidos', () => {
    expect(formatRg('123')).toBe('123');
  });
});

describe('formatCurrency', () => {
  it.each([
    [ProductCurrency.BRL, 'R$ 120.000,00'],
    [ProductCurrency.USD, 'US$ 120.000,00'],
  ])('formats %s in pt-BR without conversion', (currency, expected) => {
    expect(formatCurrency(120000, currency).replace(/\u00a0/g, ' ')).toBe(
      expected,
    );
  });

  it('keeps formatBRL as a compatible BRL wrapper', () => {
    expect(formatBRL(120000)).toBe(formatCurrency(120000, ProductCurrency.BRL));
  });
});

describe('numberToWords', () => {
  it('escreve em reais por padrão', () => {
    expect(numberToWords(1500)).toBe('um mil e quinhentos reais');
    expect(numberToWords(0)).toBe('zero reais');
  });

  it('escreve em dólares quando a venda é em USD', () => {
    expect(numberToWords(1, ProductCurrency.USD)).toBe('um dólar');
    expect(numberToWords(250000.5, ProductCurrency.USD)).toBe(
      'duzentos e cinquenta mil dólares e cinquenta centavos',
    );
    expect(numberToWords(0, ProductCurrency.USD)).toBe('zero dólares');
  });

  it('usa "de" em valor redondo de milhão ou bilhão', () => {
    expect(numberToWords(1000000)).toBe('um milhão de reais');
    expect(numberToWords(2000000, ProductCurrency.USD)).toBe(
      'dois milhões de dólares',
    );
    expect(numberToWords(1500000)).toBe('um milhão, quinhentos mil reais');
    expect(numberToWords(1000000.5, ProductCurrency.USD)).toBe(
      'um milhão de dólares e cinquenta centavos',
    );
  });

  it('arredonda em centavos antes de separar inteiro e centavos', () => {
    expect(numberToWords(1.01, ProductCurrency.USD)).toBe(
      'um dólar e um centavo',
    );
    expect(numberToWords(1.999)).toBe('dois reais');
    expect(numberToWords(0.004)).toBe('zero reais');
  });

  it('trata moeda null como real', () => {
    expect(numberToWords(1, null)).toBe('um real');
    expect(formatCurrency(10, null).replace(/\u00a0/g, ' ')).toBe('R$ 10,00');
  });
});
