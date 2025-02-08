import { Injectable, inject, NgZone } from '@angular/core';
import { Database, ref, onValue, off, query, limitToLast } from '@angular/fire/database';
import { Observable } from 'rxjs';

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {
  private db = inject(Database);
  private ngZone = inject(NgZone);
  private realtimeUnsubscribe: (() => void) | null = null; // Store listener reference

  getTestingSessions(): Observable<any[]> {
    return new Observable<any[]>((observer) => {
      this.ngZone.runOutsideAngular(() => {
        const sessionsRef = ref(this.db, 'TestingSessions');
        onValue(sessionsRef, (snapshot) => {
          const sessions = snapshot.val();
          const sessionsArray = Object.keys(sessions || {}).map((key) => ({
            key,
            ...sessions[key],
          }));
          this.ngZone.run(() => observer.next(sessionsArray));
        });
      });
    });
  }

  getDAQData(sessionId: string): Observable<any[]> {
    return new Observable<any[]>((observer) => {
      this.ngZone.runOutsideAngular(() => {
        const daqDataRef = ref(this.db, `TestingSessions/${sessionId}/DAQData`);
        onValue(daqDataRef, (snapshot) => {
          const data = snapshot.val();
          const dataArray = Object.keys(data || {}).map((key) => data[key]);
          this.ngZone.run(() => observer.next(dataArray));
        });
      });
    });
  }

  listenToRealtimeDAQData(): Observable<any[]> {
    return new Observable<any[]>((observer) => {
      this.ngZone.runOutsideAngular(() => {
        // Unsubscribe previous listener to prevent memory leaks
        if (this.realtimeUnsubscribe) {
          this.realtimeUnsubscribe();
        }

        const realtimeRef = query(ref(this.db, `Realtime/DAQData`), limitToLast(100));
        this.realtimeUnsubscribe = onValue(realtimeRef, (snapshot) => {
          const data = snapshot.val();
          const dataArray = Object.keys(data || {}).map((key) => data[key]);
          this.ngZone.run(() => observer.next(dataArray));
        });
      });
    });
  }
}
