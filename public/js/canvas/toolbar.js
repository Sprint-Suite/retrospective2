// The zoom controls under the board: zoom out, the zoom level, zoom in and Fit to board.
import { ZOOM, fitWidth, zoomAbout } from '../model/view.js';
import { zoomLabel } from '../model/zoom-label.js';

const centre = ({ width, height }) => ({ x: width / 2, y: height / 2 });

export function wireToolbar(stageApi, container) {
  const level = document.getElementById('zoom-level');
  const viewport = () => ({ width: container.clientWidth, height: container.clientHeight });
  const zoomTo = (zoom) => {
    const size = viewport();
    const view = zoomAbout(stageApi.getView(), zoom, centre(size), {
      viewport: size,
      boardHeight: stageApi.boardHeight(),
    });
    stageApi.setView(view);
  };
  const zoomBy = (factor) => zoomTo(stageApi.getView().zoom * factor);
  document.getElementById('zoom-out').addEventListener('click', () => zoomBy(1 / ZOOM.step));
  document.getElementById('zoom-in').addEventListener('click', () => zoomBy(ZOOM.step));
  document.getElementById('zoom-fit').addEventListener('click', () => {
    const view = fitWidth(stageApi.getView(), viewport(), stageApi.boardHeight());
    stageApi.setView(view, { animate: true });
  });
  stageApi.onViewChange((view) => {
    level.textContent = zoomLabel(view.zoom);
  });
}
