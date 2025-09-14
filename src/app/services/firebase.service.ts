import { Injectable, NgZone, inject, EnvironmentInjector } from '@angular/core';
import { Database, ref, onValue, query, limitToLast } from '@angular/fire/database';
import { Observable, throwError } from 'rxjs';
import { throttleTime, distinctUntilChanged, debounceTime, catchError } from 'rxjs/operators';
import { HttpClient } from '@angular/common/http';

@Injectable({
  providedIn: 'root',
})

export class FirebaseService {
  private db = inject(Database); 
  private environmentInjector = inject(EnvironmentInjector); 
  private realtimeUnsubscribe: (() => void) | null = null;

  constructor(private ngZone: NgZone, private http: HttpClient) {}

  /** Fetch testing sessions */
  getTestingSessions(): Observable<any[]> {
    return new Observable<any[]>((observer) => {
      this.environmentInjector.runInContext(() => {
        const sessionsRef = ref(this.db, 'TestingSessions');
        this.ngZone.run(() => {
          onValue(sessionsRef, (snapshot) => {
            this.ngZone.run(() => {
              const sessions = snapshot.val();
              const sessionsArray = sessions
                ? Object.keys(sessions).map((key) => ({ key, ...sessions[key] }))
                : [];
              observer.next(sessionsArray);
            });
          }, (error) => {
            this.ngZone.run(() => {
              observer.error(error);
            });
          });
        });
      });
    }).pipe(
      debounceTime(1000),
      distinctUntilChanged(),
      catchError((error) => {
        console.error('Error fetching sessions:', error);
        return throwError(() => new Error('Failed to load sessions from Firebase.'));
      })
    );
  }

  /** Fetch historical DAQ data */
  getDAQData(sessionId: string): Observable<any[]> {
    return new Observable<any[]>((observer) => {
      this.environmentInjector.runInContext(() => {
        const daqDataRef = ref(this.db, `TestingSessions/${sessionId}/DAQData`);
        this.ngZone.run(() => {
          onValue(daqDataRef, (snapshot) => {
            this.ngZone.run(() => {
              const data = snapshot.val();
              const dataArray = data ? Object.keys(data).map((key) => data[key]) : [];
              observer.next(dataArray);
            });
          }, (error) => {
            this.ngZone.run(() => {
              console.error('Error loading DAQ data:', error);
              observer.error(new Error('Failed to load DAQ data.'));
            });
          });
        });
      });
    }).pipe(
      catchError((error) => {
        console.error('Caught error in DAQ observable:', error);
        return throwError(() => new Error('DAQ data could not be retrieved.'));
      })
    );
  }


  /** Fetch real-time DAQ data */
  listenToRealtimeDAQData(): Observable<any[]> {
    return new Observable<any[]>((observer) => {
      this.environmentInjector.runInContext(() => {
        const realtimeRef = query(ref(this.db, `Realtime/DAQData`), limitToLast(100));
        this.cleanupRealtimeListener();

        this.ngZone.run(() => {
          this.realtimeUnsubscribe = onValue(realtimeRef, (snapshot) => {
            this.ngZone.run(() => {
              const data = snapshot.val();
              observer.next(data ? Object.keys(data).map((key) => data[key]) : []);
            });
          }, (error) => {
            this.ngZone.run(() => {
              console.error('Error loading real-time DAQ data:', error);
              observer.error(new Error('Failed to load real-time DAQ data.'));
            });
          });
        });
      });
    }).pipe(
      throttleTime(1000),
      distinctUntilChanged(),
      catchError((error) => {
        console.error('Caught error in real-time DAQ observable:', error);
        return throwError(() => new Error('Realtime data could not be retrieved.'));
      })
    );
  }


  /** Clean up Firebase real-time listener */
  cleanupRealtimeListener() {
    if (this.realtimeUnsubscribe) {
      console.log('Cleaning up Firebase real-time listener...');
      this.realtimeUnsubscribe();
      this.realtimeUnsubscribe = null;
    }
  }

}
