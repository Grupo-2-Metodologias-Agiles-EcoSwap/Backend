import { jest } from '@jest/globals';

// La moderación con Gemini se simula para no llamar a la API real durante las pruebas.
const moderateChatMessage = jest.fn();
jest.unstable_mockModule('../src/service/geminiService.js', () => ({
  moderateChatMessage,
  moderateProductContent: jest.fn(),
  generateProductDescription: jest.fn(),
  generateProductFields: jest.fn(),
  generateJson: jest.fn(),
  embed: jest.fn(),
}));

const { default: request } = await import('supertest');
const { app } = await import('../src/server.js');
const { supabase } = await import('../src/config/supabaseClient.js');

const CHAT = { buyer_id: 'user-id-123', seller_id: 'user-bbb' };

// Construye un mock de supabase.from() para las tablas chats y messages.
const mockTables = ({ chat = CHAT, messages = [], inserted = null, onUpdate = jest.fn() } = {}) => {
  jest.spyOn(supabase, 'from').mockImplementation((table) => {
    if (table === 'chats') {
      return {
        select: () => ({
          eq: () => ({ single: async () => ({ data: chat, error: chat ? null : { message: 'not found' } }) }),
        }),
      };
    }
    if (table === 'messages') {
      return {
        select: () => ({ eq: () => ({ order: async () => ({ data: messages, error: null }) }) }),
        insert: () => ({ select: () => ({ single: async () => ({ data: inserted, error: null }) }) }),
        update: (values) => ({ eq: async (_col, id) => { onUpdate(values, id); return { error: null }; } }),
      };
    }
    return {};
  });
};

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

describe('Endpoints de Chat y Mensajería', () => {
  beforeEach(() => {
    jest.spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: { id: 'user-id-123', email: 'estudiante@upc.edu.pe' } },
      error: null,
    });
    moderateChatMessage.mockResolvedValue({ allowed: true, reason: 'Mensaje válido', category: null });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    moderateChatMessage.mockReset();
  });

  test('Debería denegar acceso si el usuario no participa en el chat (GET /chats/:chatId/messages)', async () => {
    mockTables({ chat: { buyer_id: 'user-aaa', seller_id: 'user-bbb' } });

    const res = await request(app)
      .get('/chats/chat-999/messages')
      .set('Authorization', 'Bearer valid-token');

    expect(res.statusCode).toEqual(403);
    expect(res.body.error).toContain('No tienes permiso');
  });

  test('Debería retornar 404 si el chat no existe', async () => {
    mockTables({ chat: null });

    const res = await request(app)
      .get('/chats/chat-inexistente/messages')
      .set('Authorization', 'Bearer valid-token');

    expect(res.statusCode).toEqual(404);
  });

  test('Debería retornar el historial de mensajes para un participante (GET /chats/:chatId/messages)', async () => {
    mockTables({
      messages: [
        { id: 1, content: 'Hola, ¿sigue disponible el libro?', sender_id: 'user-id-123', chat_id: 'chat-1' },
        { id: 2, content: 'Sí, nos vemos en el pabellón H', sender_id: 'user-bbb', chat_id: 'chat-1' },
      ],
    });

    const res = await request(app)
      .get('/chats/chat-1/messages')
      .set('Authorization', 'Bearer valid-token');

    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0].content).toBe('Hola, ¿sigue disponible el libro?');
  });

  test('Debería enviar un mensaje si es participante (POST /chats/:chatId/messages)', async () => {
    mockTables({ inserted: { id: 10, content: 'Llego en 5', sender_id: 'user-id-123', chat_id: 'chat-1' } });

    const res = await request(app)
      .post('/chats/chat-1/messages')
      .set('Authorization', 'Bearer valid-token')
      .send({ content: 'Llego en 5' });

    expect(res.statusCode).toEqual(201);
    expect(res.body.content).toBe('Llego en 5');
  });

  test('Debería reemplazar el mensaje cuando la moderación con IA lo bloquea (HU12)', async () => {
    const onUpdate = jest.fn();
    mockTables({ inserted: { id: 11, content: 'mensaje ofensivo', sender_id: 'user-id-123' }, onUpdate });
    moderateChatMessage.mockResolvedValue({ allowed: false, reason: 'Acoso o insultos', category: 'Acoso o insultos' });

    const res = await request(app)
      .post('/chats/chat-1/messages')
      .set('Authorization', 'Bearer valid-token')
      .send({ content: 'mensaje ofensivo' });

    expect(res.statusCode).toEqual(201);
    await flushPromises();

    expect(moderateChatMessage).toHaveBeenCalledWith({ content: 'mensaje ofensivo' });
    expect(onUpdate).toHaveBeenCalledTimes(1);
    const [values, id] = onUpdate.mock.calls[0];
    expect(id).toBe(11);
    expect(values.content).toContain('Mensaje eliminado por moderación automática');
  });
});
