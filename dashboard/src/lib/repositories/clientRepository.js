import { MOCK_CLIENTS } from '../mockData';
import { saveClientsToStorage, loadClientsFromStorage, clearClientsFromStorage } from '../clientStorage';

/**
 * Client Repository Interface definition and Mock Implementation.
 * 
 * Provides an abstraction so the scoring engine and UI never interact directly
 * with the underlying storage (IndexedDB, mock array, or future PostgreSQL).
 */
export class ClientRepository {
  async getClients() {
    throw new Error('Not implemented');
  }
  async saveClients(clients) {
    throw new Error('Not implemented');
  }
  async clearClients() {
    throw new Error('Not implemented');
  }
}

/**
 * Mock Client Repository.
 * Uses in-memory state initialized from IndexedDB/localStorage with fallback to default MOCK_CLIENTS.
 */
export class MockClientRepository extends ClientRepository {
  constructor() {
    super();
    this.clients = null;
  }

  async getClients() {
    if (this.clients && this.clients.length > 0) {
      return this.clients;
    }

    // Try restoring from IndexedDB / local storage
    const stored = await loadClientsFromStorage();
    if (stored && stored.length > 0) {
      this.clients = stored;
      return this.clients;
    }

    // Default to realistic mock dataset
    this.clients = [...MOCK_CLIENTS];
    await saveClientsToStorage(this.clients);
    return this.clients;
  }

  async saveClients(newClients) {
    if (!Array.isArray(newClients)) throw new Error('Clients must be an array');
    this.clients = [...newClients];
    await saveClientsToStorage(this.clients);
    return this.clients;
  }

  async clearClients() {
    this.clients = [];
    await clearClientsFromStorage();
    return [];
  }

  async resetToDefaultMock() {
    this.clients = [...MOCK_CLIENTS];
    await saveClientsToStorage(this.clients);
    return this.clients;
  }
}

// Singleton repository instance
export const clientRepository = new MockClientRepository();

