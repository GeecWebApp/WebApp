import { Component, OnInit, ViewChild, ElementRef, NgZone } from '@angular/core';
import { FirebaseService } from './services/firebase.service';
import ApexCharts from 'apexcharts';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Loader } from '@googlemaps/js-api-loader';
import { throttleTime } from 'rxjs/operators';

@Component({
  selector: 'app-root',
  standalone: true,
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css'],
  imports: [CommonModule, FormsModule],
})
export class AppComponent implements OnInit {
  sessions: any[] = [];
  selectedSession: string = '';
  daqData: any[] = [];
  charts: any = {}; // Store charts in an object
  isRealtime: boolean = false;
  map: google.maps.Map | null = null; // Google Map instance
  marker: google.maps.marker.AdvancedMarkerElement | null = null; // Single marker for the latest data point

  @ViewChild('chartContainer', { static: false }) chartContainer!: ElementRef;

  constructor(
    private firebaseService: FirebaseService,
    private ngZone: NgZone
  ) {}

  ngOnInit() {
    console.log('Initializing application...');
    
    // Initialize Google Map
    this.initializeMap();
  
    this.firebaseService.getTestingSessions().subscribe((sessions: any[]) => {
      this.sessions = sessions.map((session) => ({
        key: session.key,
        ...session,
      }));
      console.log('Fetched testing sessions:', this.sessions);
    });
  }
  

  onSelectSession(sessionId: string) {
    console.log('Session selected:', sessionId);
    this.selectedSession = sessionId;
    this.daqData = [];
    this.destroyCharts(); // Clear all charts when switching sessions
  
    if (sessionId === 'realtime') {
      this.isRealtime = true;
      console.log('Listening to real-time DAQ data...');
      this.ngZone.run(() => {  // Ensures Firebase runs inside Angular Zone
        this.firebaseService.listenToRealtimeDAQData()
        .pipe(throttleTime(2000)) // Process updates only every 2 seconds
        .subscribe((data: any[]) => {
          this.ngZone.run(() => {
            if (data.length > 0) {
              this.updateMap(data);
              this.destroyCharts();
              this.updateCharts(data);
            }
          });
        });
      });
    } else {
      this.isRealtime = false;
      console.log(`Fetching DAQ data for session: ${sessionId}`);
      this.ngZone.run(() => {  // ✅ Ensures Firebase updates UI properly
        this.firebaseService.getDAQData(sessionId).subscribe((data: any[]) => {
          console.log('DAQ data received for session:', data);
          this.daqData = data;
          this.updateMap(data);
          this.plotData();
        });
      });
    }
  }
  

  async initializeMap() {
    const mapElement = document.getElementById('map');
  
    if (!mapElement) {
      console.error('Map container not found. Retrying in 500ms...');
      setTimeout(() => this.initializeMap(), 500);
      return;
    }
  
    const loader = new Loader({
      apiKey: 'AIzaSyArjUJOr9sYJlyZNM639x0fLj7_7eIkKGI',
      version: 'weekly',
      libraries: ['maps', 'marker'],
    });
  
    try {
      await loader.load(); // Ensure Google Maps API is fully loaded
  
      if (!window.google || !window.google.maps) {
        console.error('Google Maps API did not load properly.');
        return;
      }
  
      const { Map } = await google.maps.importLibrary('maps') as google.maps.MapsLibrary;
  
      this.map = new Map(mapElement, {
        center: { lat: 0, lng: 0 },
        zoom: 5,
        mapId: '17156b87a959303d', // 🔹 Replace this with your actual Map ID
      });
  
      console.log('Google Map initialized successfully with Map ID.');
  
      setTimeout(() => {
        google.maps.event.trigger(this.map!, 'resize');
      }, 100);
    } catch (error) {
      console.error('Error initializing Google Maps:', error);
    }
  }
  
  

  async updateMap(data: any[]) {
    if (!this.map) {
      console.warn('Map not initialized yet. Retrying in 500ms...');
      setTimeout(() => this.updateMap(data), 500);
      return;
    }
  
    const latestData = data[data.length - 1];
  
    if (latestData && latestData['Latitude'] && latestData['Longitude']) {
      const position = new google.maps.LatLng(
        parseFloat(latestData['Latitude']),
        parseFloat(latestData['Longitude'])
      );
  
      console.log('Latest GPS position:', position);
  
      if (this.marker) {
        this.marker.map = null;
      }
  
      const { AdvancedMarkerElement } = await google.maps.importLibrary('marker') as google.maps.MarkerLibrary;
      this.marker = new AdvancedMarkerElement({
        position,
        map: this.map,
        title: `Lat: ${latestData['Latitude']}, Lng: ${latestData['Longitude']}`,
      });
  
      this.map.setCenter(position);
      if (this.map.getZoom() !== 15) {
        this.map.setZoom(15);
      }
    } else {
      console.error('Invalid GPS data.');
    }
  }
  
  

  destroyCharts() {
    console.log('Destroying all charts...');
    Object.keys(this.charts).forEach((key) => {
      if (this.charts[key]) {
        console.log(`Destroying chart with key ${key}`);
        this.charts[key].destroy();
      }
    });
    this.charts = {}; // Clear chart references
    console.log('All charts destroyed.');
  }

  updateCharts(newData: any[]) {
    const sensorKeys = [
      'Battery Current',
      'Motor Current',
      'Battery Voltage',
      'Motor Voltage',
    ];

    const time = newData.map((item) => item['Time'] || null);
    const powerData = newData.map(
      (item) => (item['Battery Voltage'] || 0) * (item['Battery Current'] || 0)
    );
    const motorPowerData = newData.map(
      (item) => (item['Motor Voltage'] || 0) * (item['Motor Current'] || 0)
    );

    console.log('Updating charts with new data...');

    // Update sensor-specific charts
    sensorKeys.forEach((key, index) => {
      const data = newData.map((item) => item[key] || null);
      const canvasId = `chart-${index}`;
      this.createOrUpdateChart(canvasId, key, data, time);
    });

    // Add Overall Power Chart
    this.createOrUpdateChart('chart-power', 'Overall Power', powerData, time);

    // Add Motor Power Chart
    this.createOrUpdateChart('chart-motor-power', 'Motor Power', motorPowerData, time);
  }

  plotData() {
    const sensorKeys = [
      'Battery Current',
      'Motor Current',
      'Battery Voltage',
      'Motor Voltage',
    ];

    const powerData = this.daqData.map(
      (item) => (item['Battery Voltage'] || 0) * (item['Battery Current'] || 0)
    );
    const motorPowerData = this.daqData.map(
      (item) => (item['Motor Voltage'] || 0) * (item['Motor Current'] || 0)
    );
    const time = this.daqData.map((item) => item['Time']);

    console.log('Plotting historical data...');

    // Plot sensor-specific charts
    sensorKeys.forEach((key, index) => {
      const data = this.daqData.map((item) => item[key]);
      const canvasId = `chart-${index}`;
      this.createOrUpdateChart(canvasId, key, data, time);
    });

    // Add Overall Power Chart
    this.createOrUpdateChart('chart-power', 'Overall Power', powerData, time);

    // Add Motor Power Chart
    this.createOrUpdateChart('chart-motor-power', 'Motor Power', motorPowerData, time);
  }

  createOrUpdateChart(canvasId: string, title: string, data: number[], time: any[]) {
    console.log(`Creating or updating chart with ID: ${canvasId}`);
  
    setTimeout(() => {
      const canvasElement = document.getElementById(canvasId) || 
                            (this.chartContainer?.nativeElement 
                              ? this.chartContainer.nativeElement.querySelector(`#${canvasId}`) 
                              : null);
  
      if (!canvasElement) {
        console.error(`Chart container not found for ID: ${canvasId}`);
        return;
      }
  
      const seriesData = data.map((value, idx) => ({
        x: time[idx],
        y: value,
      }));
  
      let yAxisTitle = 'Value';
      if (title.toLowerCase().includes('current')) yAxisTitle = 'Current (A)';
      else if (title.toLowerCase().includes('voltage')) yAxisTitle = 'Voltage (V)';
      else if (title.toLowerCase().includes('power')) yAxisTitle = 'Power (W)';
  
      if (this.charts[canvasId]) {
        console.log(`Updating existing chart for ${title}`);
        this.charts[canvasId].updateSeries([{ name: title, data: seriesData }], true);
      } else {
        console.log(`Creating new chart for ${title}`);
        
        const chart = new ApexCharts(canvasElement, {
          chart: {
            type: 'line',
            height: 300,
            animations: { enabled: false },
            events: {
              mouseMove: () => {} // Removes passive event listener issues
            }
          },
          series: [{ name: title, data: seriesData }],
          xaxis: { type: 'datetime', title: { text: 'Time' } },
          yaxis: { title: { text: yAxisTitle } },
          title: { text: title, align: 'center' },
        });
  
        chart.render();
        this.charts[canvasId] = chart;
      }
    }, 100);
  }
  
}
