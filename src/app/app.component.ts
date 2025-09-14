import { Component, OnInit, OnDestroy, ViewChild, ElementRef, NgZone} from '@angular/core';
import { FirebaseService } from './services/firebase.service';
import ApexCharts from 'apexcharts';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { environment } from '../environments/environment'; 
import { HttpClient } from '@angular/common/http';

@Component({
  selector: 'app-root',                 // The HTML tag to load the app
  standalone: true,                     // Standalone Angular app
  templateUrl: './app.component.html',  // HTML template file for the app
  styleUrls: ['./app.component.css'],   // CSS file for styling the app
  imports: [CommonModule, FormsModule], // Import common Angular features into this app
})

export class AppComponent implements OnInit, OnDestroy {
  sessions: any[] = [];                                                                                   // List of testing sessions fetched from Firebase
  selectedSession: string = '';                                                                           // ID of the current selected session
  daqData: any[] = [];                                                                                    // DAQ data from Firebase
  charts: { [key: string]: ApexCharts } = {};                                                             // Chart instances, keyed by ID
  isRealtime: boolean = false;                                                                            // Flag for enabling/disabling real-time updates
  map: google.maps.Map | null = null;                                                                     // Google Maps instance 
  marker: google.maps.Marker | null = null;                                                               // Loaction Marker instance
  heatmapLayers: { [key: string]: google.maps.visualization.HeatmapLayer } = {};                          // Heatmap Layers    
  heatmapData: { [key: string]: google.maps.MVCArray<google.maps.visualization.WeightedLocation> } = {};  // Heatmap data
  isDownloading: boolean = false;                                                                         // Prevents multiple PDF download requests simultaneously
  mapLoadFailed: boolean = false;                                                                         // Flag for map failure

  // RxJS Subject to manage subscriptions and clean up on destroy 
  private unsubscribe$ = new Subject<void>();   

  // ViewChild to reference DOM containers for charts and maps in HTML
  @ViewChild('chartContainer', { static: false }) chartContainer!: ElementRef;
  @ViewChild('mapContainer', { static: false }) mapContainerRef!: ElementRef;

  constructor(private firebaseService: FirebaseService, private ngZone: NgZone, private http: HttpClient) {}

  // Runs when application is initialized
  ngOnInit() {
    console.log('Initializing application...');
    this.firebaseService.getTestingSessions()
      .pipe(takeUntil(this.unsubscribe$))
      .subscribe({
        next: (sessions) => {
          this.sessions = sessions;
        },
        error: (err) => {
          console.error('Error fetching testing sessions:', err);
          alert('Unable to load testing sessions. Please check your network connection.');
        }
      });
  }


  // Runs when an app component is destroyed
  ngOnDestroy() {
    console.log('Cleaning up component...');
    this.firebaseService.cleanupRealtimeListener(); // Stop any active real-time Firebase listeners
    this.unsubscribe$.next();                       // Notify all `takeUntil` observables to complete
    this.unsubscribe$.complete();                   // Mark the subject as complete so it can't be used again
    this.destroyCharts();                           // Clean up all chart instances to prevent memory leaks
  }
  
  /** Handle Test Session selection */
  onSelectSession(sessionId: string) {
    if (this.marker) {                              // Remove old marker if it exists
      this.marker.setMap(null);
      this.marker = null;
    }    
    
    this.selectedSession = sessionId;               // Reset session state
    this.daqData = [];
    this.destroyCharts();
    
    if (!this.unsubscribe$.closed) {                // Reset subscription stream
      this.unsubscribe$.next(); 
      this.unsubscribe$.complete();
    }

    this.unsubscribe$ = new Subject<void>();        // New stream for the new session
    this.firebaseService.cleanupRealtimeListener();
    
    this.ngZone.runOutsideAngular(() => {
      this.firebaseService.getDAQData(sessionId)
        .pipe(takeUntil(this.unsubscribe$))
        .subscribe({
          next: (data) => {
            requestAnimationFrame(() => {
              this.ngZone.run(() => {
                this.updateCharts(data);
                this.updateMap(data);
                this.updateHeatmaps(data);
              });
            });
          },
          error: (err) => {
            console.error('Error fetching DAQ data:', err);
            alert('Failed to load data for the selected session. Please try again later.');
          }
        });
    });
  }

  
  /** Dynamically loads the Google Maps JavaScript API */
  private async loadGoogleMapsApi(): Promise<void> {
    return new Promise<void>((resolve, reject) => {                                                                                 // Starts a new Promise, waits until the script is fully loaded before resolving
      if (window.google && window.google.maps) {    
        resolve();                                                                                                                  // If Maps API is already loaded, resolve immediately
        return;
      }
   
      const existingScript = document.querySelector('script[src*="maps.googleapis.com"]');                                          // Check if there is already a <script> tag in the page for Google Maps
      if (existingScript) {                                                                                                         // If the script is already loading, wait for it to finish.
        existingScript.addEventListener('load', () => resolve());
        return;
      }
      
      const script = document.createElement('script');
      script.src = `https://maps.googleapis.com/maps/api/js?key=${environment.googleMapsApiKey}&libraries=visualization`;
      script.async = true;                                                                                                          // Loads it in the background without blocking rendering.
      script.defer = true;
  
      script.onload = () => {                                                                                                       // Resolve if google.maps is now available
        if (window.google && window.google.maps) {
          resolve();
        } else {
          reject(new Error('Google Maps API failed to load.'));
        }
      };
      script.onerror = () => {
        console.error('Google Maps API script failed to load.');
        alert('Unable to load the map. Please check your internet connection or try again later.');
        reject(new Error('Failed to load Google Maps API.'));
      };

      document.head.appendChild(script);                                                                                           // Add the script to the DOM to start loading in HTML
    });
  }
  
  /** Sets up the map UI once the API is ready */
  async initializeMap() {
    const mapElement = this.mapContainerRef?.nativeElement;

    if (!mapElement) return;
    if (this.map) return;

    try {
      await this.loadGoogleMapsApi();

      if (!window.google || !window.google.maps) {
        throw new Error('Google Maps API is not available after load.');
      }

      this.map = new google.maps.Map(mapElement, {
        center: { lat: 0, lng: 0 },
        zoom: 3,
        mapTypeId: google.maps.MapTypeId.ROADMAP,
      });
    } catch (error) {
      console.error('Map initialization failed:', error);
      this.map = null; // Explicitly mark as failed
      this.mapLoadFailed = true; // Set a flag to update UI
    }
  }

  retryLoadMap() {
    this.mapLoadFailed = false;
    this.initializeMap();
  }
  
  /** Plot the latest GPS point on map */
  async updateMap(data: any[]) {
    if (!this.map) {                                                                         // Ensure map has been initialized before trying to plot 
      //console.warn('Map not initialized yet.');
      return;
    }
    if (!data || data.length === 0) {                                                       // If there is no usable DAQ data yet, log and skip processing
      //console.warn('No DAQ data received for mapping.');
      return;
    }

    const latestData = data                                                                 // Filter only entries with valid GPS coordinates
      .filter(item => item.Latitude && item.Longitude)                                      // Filter out records without GPS data
      .reduce((latest, item) => (item.Time > (latest?.Time || 0) ? item : latest), null);   // Find the entry with most recent timestamp
    if (latestData) {
      const lat = parseFloat(latestData.Latitude);                                          // Parse the coordinates as floats (in case they're stored as strings)
      const lng = parseFloat(latestData.Longitude);
      if (isNaN(lat) || isNaN(lng)) {                                                       // If parsing failed (invalid format), skip the update
        console.warn('Invalid GPS data detected. Skipping update.');
        return;
      }
      const position = new google.maps.LatLng(lat, lng);                                    // Wrap the coordinates into a LatLng object to pass to Maps API
      if (!this.marker) {                                                                   // If no marker exists, create one
        //console.log(`Placing new marker at [${lat}, ${lng}]`);
        this.marker = new google.maps.Marker({
          position,                                                                         // GPS position
          map: this.map,                                                                    // Attach to the map instance
          title: `Lat: ${lat}, Lng: ${lng}`,                                                // Tooltip when hovering
          animation: google.maps.Animation.DROP,                                            // Drop animation
        });
      } else {
        this.marker.setPosition(position);                                                  // If marker exists, move to new position
      }
      this.map.setZoom(17);                                                                 // Zoom in
      this.map.panTo(position);                                                             // Center map on new location
    } else {    
      //console.warn('No valid GPS data found in batch.');
    }
  }
  
  /** Show or hide a specific heatmap layer */
  toggleHeatmap(key: string) {
    if (!this.heatmapLayers[key]) {                                 // If the heatmap doesn’t exist yet, log and exit
      //console.warn(`Heatmap for ${key} is not initialized.`);
      return;
    }
    const currentMap = this.heatmapLayers[key].getMap();            // If it's visible, hide it
    this.heatmapLayers[key].setMap(currentMap ? null : this.map);   // If it's hidden, re-attach it to the map
  }
  
  /** Update all heatmap layers */
  updateHeatmaps(data: any[]) {
    if (!this.map) {                                                                                                 // If map isn't ready, wait 500ms and retry (Prevents errors if data loads before Google Maps finishes initializing)
      //console.warn('Map not initialized yet. Retrying in 500ms...');
      setTimeout(() => this.updateHeatmaps(data), 500);
      return;
    }
   
    const heatmapKeys = ['Battery Voltage',                                                                         // Heatmap Keys
                        'Motor Voltage', 
                        'Battery Current', 
                        'Motor Current', 
                        'Wheel Speed', 
                        'GPS Speed'];
  
    heatmapKeys.forEach((key) => {
      if (!this.heatmapData[key]) {
        this.heatmapData[key] = new google.maps.MVCArray();                                                         // Create new if it doesn't exist
      } else {
        this.heatmapData[key].clear();                                                                              // Clear existing data before updating
      }
      const heatmapPoints = data                                                                                    // Convert DAQ data into heatmap points
        .filter((item) => item.Latitude && item.Longitude && item[key] !== undefined)                               // Only valid entries
        .map((item) => {
          return {
            location: new google.maps.LatLng(parseFloat(item.Latitude), parseFloat(item.Longitude)),                // GPS point
            weight: parseFloat(item[key]) || 0,                                                                     // Weight (Ex: how "hot" the point is)
          };
        });
      
      heatmapPoints.forEach((point) => this.heatmapData[key].push(point));                                          // Add each point to the heatmap data array
      if (!this.heatmapLayers[key]) {                                                                               // If the heatmap doesn’t exist yet, create it and attach to map
        this.heatmapLayers[key] = new google.maps.visualization.HeatmapLayer({
          data: this.heatmapData[key],
          dissipating: true,
          map: this.map,
        });
      } else {
        this.heatmapLayers[key].setData(this.heatmapData[key]);                                                     // If it already exists, update its data to show the new batch
      }
    });
  }

  /** Update charts */
  updateCharts(data: any[]) {
    this.daqData = [...data];                                                 // Store a copy of incoming DAQ data
  
    requestAnimationFrame(() => this.createCharts(false));                    // Schedule chart update after next frame for smooth rendering
    
    setTimeout(() => {                                                        // Delay ensures the map container exists in the DOM HTML before touching it
      const mapElement = this.mapContainerRef?.nativeElement;
      
      if (!mapElement) {
        //console.warn('Map container not found. Retrying in 100ms...');        // Tries again after 100ms if the Map container isn't ready
        setTimeout(() => this.updateCharts(data), 100);
        return;
      }
      
      const shouldInit = !this.map;                                           // Flag for map creation
      if (shouldInit) {                                                       // Ensures that Google Maps and its layers are updated after data is loaded
        this.initializeMap().then(() => {
          this.updateMap(data);
          this.updateHeatmaps(data);
        });
      } else {                                                                // Initializes the map if it doesn’t already exist
        this.updateMap(data);
        this.updateHeatmaps(data);
      }
    }, 100);
  }
  
  /** Create or update all charts */
  createCharts(isRealtime: boolean) {

    // Map each metric to a data series
    const wheelSpeedData = this.daqData.map((item) => ({ x: item['Time'], y: (item['Wheel Speed'] || 0 ) }));
    const gpsSpeedData = this.daqData.map((item) => ({ x: item['Time'], y: (item['GPS Speed'] || 0 ) * 3.6 }));
    const batCurData = this.daqData.map((item) => ({ x: item['Time'], y: item['Battery Current'] || 0 }));
    const motCurData = this.daqData.map((item) => ({ x: item['Time'], y: item['Motor Current'] || 0 }));
    const batVolData = this.daqData.map((item) => ({ x: item['Time'], y: item['Battery Voltage'] || 0 }));
    const motVolData = this.daqData.map((item) => ({ x: item['Time'], y: item['Motor Voltage'] || 0 }));
    const overallPowData = this.daqData.map((item) => ({ x: item['Time'], y: (item['Battery Voltage'] || 0) * (item['Battery Current'] || 0) }));
    const motPowData = this.daqData.map((item) => ({ x: item['Time'], y: (item['Motor Voltage'] || 0) * (item['Motor Current'] || 0) }));

    // Render each chart
    this.createAChart('chart-wheelSpeed', 'Wheel Speed', 'Speed (km/h)', wheelSpeedData);
    this.createAChart('chart-gpsSpeed', 'GPS Speed', 'Speed (km/h)', gpsSpeedData);
    this.createAChart('chart-batCur', 'Battery Current', 'Battery Current (A)', batCurData);
    this.createAChart('chart-motCur', 'Motor Current', 'Motor Current (A)', motCurData);
    this.createAChart('chart-batVol', 'Battery Voltage', 'Battery Voltage (V)', batVolData);
    this.createAChart('chart-motVol', 'Motor Voltage', 'Motor Voltage (V)', motVolData);    
    this.createAChart('chart-overallPower', 'Overall Power', 'Overall Power (W)', overallPowData);
    this.createAChart('chart-motorPower', 'Motor Power', 'Motor Power (W)', motPowData);
  }

  /** Create or update individual chart */
  createAChart(canvasId: string, title: string, yaxis: string, seriesData: any[]) {
    if (this.charts[canvasId]) {                                                          // If chart exists, just update the data
      this.charts[canvasId].updateSeries([{ name: title, data: seriesData }], false);
    } else {                                                                              // If chart doesn't exists, create new chart
      this.destroyChart(canvasId);                                                        // Destory in case something was there
      this.charts[canvasId] = new ApexCharts(document.getElementById(canvasId), {
        chart: {
          type: 'line',
          height: '100%',
          width: '100%',                                                                  // This is key: make ApexCharts use the parent width
          offsetX: 0,                                                                     // Ensure no internal horizontal shift
          animations: { enabled: false },
          toolbar: {
            tools: { pan: false },
          },
          zoom: { enabled: false },
          parentHeightOffset: 0
        },
        grid: {
          padding: {
            left: 10,     // Enough room for Y-axis label
            right: 50,     // Avoid cutting off the end of the chart
            bottom: 50,
            top: 5
          }
        },
        stroke: { width: 1 },
        markers: { size: 0 },
        series: [{ name: title, data: seriesData }],
        xaxis: {
          type: 'datetime',
          title: {
            text: 'Time (HH:mm:ss)',
            align: 'bottom',
            offsetY: 5,
            style: {
              fontSize: '12px'
            }
          }
        },
        yaxis: {
          title: { text: yaxis },
          labels: {
            align: 'center', 
            offsetX: -5,     
            style: {
              fontSize: '12px'
            },
            formatter: (value: number): string => value.toFixed(0)
          }
        },
        tooltip: { 
          x: { format: 'HH:mm:ss' },
          y: {
            formatter: (value: number): string => value.toFixed(0) 
          }
        },
        title: { text: title, align: 'center' },
      });
      this.charts[canvasId].render();
    }
  }

  /** Destroy all charts */
  // Cleans up all charts when switching sessions or leaving the page
  destroyCharts() {
    Object.values(this.charts).forEach((chart) => {
      if (chart) {
        chart.destroy();  // Properly destroy each chart
      }
    });

    this.charts = {};     // Reset the chart storage
    //console.log('All charts destroyed.');
  }

  /** Destroy a specific chart by ID */
  // Prevents memory leaks by destroying individual chart objects safely
  destroyChart(canvasId: string) {
    if (this.charts[canvasId]) {
      //console.log(`Destroying chart: ${canvasId}`);
      try {
        if (document.getElementById(canvasId)) { 
          this.charts[canvasId].destroy();
        }
        delete this.charts[canvasId];
      } catch (error) {
        //console.warn(`Error destroying chart: ${canvasId}`, error);
      }
    }
  }

}
