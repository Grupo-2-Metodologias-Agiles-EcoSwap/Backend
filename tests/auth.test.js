import { jest } from '@jest/globals';
import { authMiddleware } from '../src/middlewares/authMiddleware.js';
import { supabase } from '../src/config/supabaseClient.js';

const buildRes = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });

const mockUser = (email) =>
  jest.spyOn(supabase.auth, 'getUser').mockResolvedValue({
    data: { user: { id: 'user-id-123', email } },
    error: null,
  });

describe('Middleware de Autenticación', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('Debería rechazar la petición sin token (401)', async () => {
    const req = { headers: {} };
    const res = buildRes();
    const next = jest.fn();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('Debería rechazar un token inválido (401)', async () => {
    jest.spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: null },
      error: { message: 'invalid token' },
    });
    const req = { headers: { authorization: 'Bearer token-invalido' } };
    const res = buildRes();
    const next = jest.fn();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('Debería rechazar correos de dominios no autorizados (403)', async () => {
    mockUser('infiltrado@empresa-externa.com');
    const req = { headers: { authorization: 'Bearer token' } };
    const res = buildRes();
    const next = jest.fn();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  test('Debería permitir correos institucionales @upc.edu.pe', async () => {
    mockUser('estudiante@upc.edu.pe');
    const req = { headers: { authorization: 'Bearer token' } };
    const res = buildRes();
    const next = jest.fn();

    await authMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user.email).toBe('estudiante@upc.edu.pe');
  });
});
