import { getFirestore } from "firebase/firestore";
import app from "./firebaseCore";

export const db = getFirestore(app);
