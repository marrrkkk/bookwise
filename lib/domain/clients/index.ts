export {
  listClients,
  type ClientListRow,
  type ClientListSort,
  type ListClientsInput,
  type ListClientsResult,
} from './list';
export {
  getClientDetail,
  type ClientDetail,
  type ClientDetailAppointment,
  type ClientDetailClient,
  type ClientHistoryAppointment,
  type ClientNoteRow,
  type ClientSubmissionSummary,
} from './detail';
export {
  createClient,
  updateClient,
  setClientBlocked,
  anonymiseClient,
  linkClientAccount,
  writeAudit,
  type CreateClientInput,
  type UpdateClientPatch,
  type WriteAuditInput,
} from './admin';
export {
  mergeClients,
  MERGE_FIELDS,
  type MergeField,
  type MergeMovedCounts,
  type MergeClientsResult,
} from './merge';
export {
  addClientNote,
  deleteClientNote,
  type ClientNoteVisibility,
  type AddClientNoteResult,
} from './notes';
