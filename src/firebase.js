import app, {
  appCheck,
  auth,
  authPersistenceReady,
  googleProvider,
} from "./firebaseCore";
import { db } from "./firebaseData";
import { getStorage } from "firebase/storage";

export const storage = getStorage(app);
export { appCheck, auth, authPersistenceReady, db, googleProvider };
export default app;
