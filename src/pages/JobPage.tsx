import { useParams } from 'react-router-dom';
import { JobView } from '../jobs/JobView';

export const JobPage = () => <JobView id={useParams().id!} />;
