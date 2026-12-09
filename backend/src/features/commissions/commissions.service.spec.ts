import { ProductCurrency } from '@prisma/client';
import { CommissionsService } from './commissions.service';

const contract = (process: Record<string, unknown>) => ({
  process_id: 'p1',
  vehicle_price: 100,
  specialist_commission_value: 1,
  office_value: 0,
  platform_value: 2,
  signed_at: null,
  specialist_name: 'Especialista',
  office_name: null,
  process: { id: 'p1', product_type: null, ...process },
});

const serviceWith = (findMany: jest.Mock) =>
  new CommissionsService({ contract: { findMany } } as any);

describe('CommissionsService.listSales', () => {
  it('ignora contratos de processos removidos pelo admin', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await serviceWith(findMany).listSales();
    expect(findMany.mock.calls[0][0].where).toEqual({
      status: 'SIGNED',
      process: { removed_at: null },
    });
  });

  it('usa a moeda da negociação, depois a do produto, depois real', async () => {
    const car = { marca: 'X', modelo: 'Y', currency: ProductCurrency.USD };
    const findMany = jest.fn().mockResolvedValue([
      contract({
        negotiation_currency: ProductCurrency.USD,
        product_type: 'CAR',
        car: { ...car, currency: ProductCurrency.BRL },
      }),
      contract({ negotiation_currency: null, product_type: 'CAR', car }),
      contract({ negotiation_currency: null }),
    ]);

    const sales = await serviceWith(findMany).listSales();

    expect(sales.map((s) => s.currency)).toEqual(['USD', 'USD', 'BRL']);
  });
});
