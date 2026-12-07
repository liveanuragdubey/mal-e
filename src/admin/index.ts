// Admin (s20): the owner's desk at /admin. Registers no slots. `loadExtra(store)` merges the
// admin-written plants (catalogExtra) into the catalogue; the mount file calls it once services are up.
export { AdminScreen, type AdminTab } from './AdminScreen';
export {
  loadExtra,
  INVITE_ALPHABET,
  newInviteCode,
  createInvite,
  setInviteActive,
  decideRequest,
  markAdded,
  matchingPlants,
  checkDraft,
  saveExtra,
  targetPath,
  guideTopic,
  setHidden,
  closeReport,
  sumStats,
  clearVisionPause,
  clearOldMeters,
  meterOwners,
  type Invite,
  type AdminServices,
} from './actions';
