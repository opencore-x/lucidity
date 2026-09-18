export const apiClient = async () => {
  throw new Error('The synthetic Journal fixture forbids network requests.');
};
export const apiFetch = apiClient;
export const getApiUrl = () => 'http://synthetic.invalid';
