import { ConsultantService } from './consultant.service';

describe('ConsultantService', () => {
  // Excluir a conta mantém a linha no banco, inativa e ainda ligada ao consultor.
  it('findAllClients não mostra contas excluídas', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const svc = new ConsultantService(
      { user: { findMany } } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    await svc.findAllClients('consultor-1');
    expect(findMany.mock.calls[0][0].where).toEqual({
      consultant_id: 'consultor-1',
      role: 'CUSTOMER',
      is_active: true,
    });
  });
});
